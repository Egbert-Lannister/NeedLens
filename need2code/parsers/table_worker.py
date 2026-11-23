"""One file per process; stdin is bytes, stdout is one JSON envelope."""

import itertools
import sys


def constrain_memory():
    limit = 128 * 1024 * 1024
    if sys.platform == "win32":
        import ctypes as c
        from ctypes import wintypes as w

        class Basic(c.Structure):
            _fields_ = [
                ("process_time", c.c_int64),
                ("job_time", c.c_int64),
                ("flags", w.DWORD),
                ("min_ws", c.c_size_t),
                ("max_ws", c.c_size_t),
                ("active", w.DWORD),
                ("affinity", c.c_size_t),
                ("priority", w.DWORD),
                ("scheduling", w.DWORD),
            ]

        class IO(c.Structure):
            _fields_ = [
                (name, c.c_uint64) for name in ("ro", "wo", "oo", "rb", "wb", "ob")
            ]

        class Extended(c.Structure):
            _fields_ = [
                ("basic", Basic),
                ("io", IO),
                ("process_memory", c.c_size_t),
                ("job_memory", c.c_size_t),
                ("peak_process", c.c_size_t),
                ("peak_job", c.c_size_t),
            ]

        kernel = c.WinDLL("kernel32", use_last_error=True)
        kernel.CreateJobObjectW.restype = w.HANDLE
        kernel.SetInformationJobObject.argtypes = [
            w.HANDLE,
            c.c_int,
            c.c_void_p,
            w.DWORD,
        ]
        kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
        kernel.GetCurrentProcess.restype = w.HANDLE
        job = kernel.CreateJobObjectW(None, None)
        info = Extended()
        info.basic.flags = 0x100  # JOB_OBJECT_LIMIT_PROCESS_MEMORY
        info.process_memory = limit
        if (
            not job
            or not kernel.SetInformationJobObject(job, 9, c.byref(info), c.sizeof(info))
            or not kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess())
        ):
            raise RuntimeError("Could not enforce parser memory limit")
        return job  # Keep the handle alive until process exit.
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (limit, limit))  # type: ignore[attr-defined]  # POSIX-only; Windows stubs omit resource.


def js_length(value):
    return len(value.encode("utf-16-le", errors="surrogatepass")) // 2


def unique_headers(values, csv_mode=False):
    used: set[str] = set()
    result: list[str] = []
    reserved = set(values) if csv_mode else set()
    for value in values:
        name, suffix = value, 1
        if name in used:
            while f"{value}_{suffix}" in used | reserved:
                suffix += 1
            name = f"{value}_{suffix}"
        used.add(name)
        result.append(name)
    return result


def parse_csv(data):
    import csv
    import io
    from itertools import islice

    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        text = data.decode("utf-16", errors="replace")
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("gb18030")
    csv.field_size_limit(10 * 1024 * 1024)

    def reader(delimiter, strict=False):
        content = normalize_csv_quotes(text, delimiter) if strict else text
        return csv.reader(
            io.StringIO(content, newline=""), delimiter=delimiter, strict=strict
        )

    delimiter, best_delta, best_average = ",", None, None
    for candidate in [",", "\t", "|", ";", "\x1e", "\x1f"]:
        sample = [r for r in islice(reader(candidate), 10) if r and r != [""]]
        average = sum(map(len, sample)) / len(sample) if sample else 0
        delta = sum(abs(len(a) - len(b)) for a, b in itertools.pairwise(sample))
        if (
            (best_delta is None or delta <= best_delta)
            and (best_average is None or average > best_average)
            and average > 1.99
        ):
            delimiter, best_delta, best_average = candidate, delta, average
    records = (r for r in reader(delimiter, True) if r and r != [""])
    try:
        headers = unique_headers(next(records, []), True)
        if len(headers) > 200:
            raise ValueError("Import exceeds 10000 rows or 200 columns")
        rows = []
        for record in records:
            if len(record) != len(headers):
                raise ValueError(
                    "Malformed CSV; check delimiters, quotes and column counts"
                )
            rows.append(dict(zip(headers, record)))
            if len(rows) > 10000:
                raise ValueError("Import exceeds 10000 rows or 200 columns")
    except csv.Error as error:
        raise ValueError(
            "Malformed CSV; check delimiters, quotes and column counts"
        ) from error
    return headers, rows


def normalize_csv_quotes(text, delimiter):
    """Papa accepts whitespace after closing quotes; csv.strict rejects it.

    Only remove whitespace outside quoted fields, never trim cell contents.
    Slices avoid building a per-character list for large uploads.
    """
    parts, start, position = [], 0, 0
    at_field_start = True
    while position < len(text):
        char = text[position]
        if at_field_start and char == '"':
            position += 1
            while position < len(text):
                closing = text.find('"', position)
                if closing < 0:
                    return text  # strict reader reports the malformed quote
                position = closing + 1
                if position < len(text) and text[position] == '"':
                    position += 1
                    continue
                end = position
                while (
                    end < len(text)
                    and text[end] not in (delimiter, "\r", "\n")
                    and text[end].isspace()
                ):
                    end += 1
                if end > position and (
                    end == len(text) or text[end] in (delimiter, "\r", "\n")
                ):
                    parts.append(text[start:position])
                    start = position = end
                break
            at_field_start = False
        else:
            at_field_start = char in (delimiter, "\r", "\n")
            position += 1
    return "".join(parts) + text[start:] if parts else text


def validate_zip(data):
    import io
    import struct
    import zipfile
    import zlib

    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        entries = archive.infolist()
        if len(entries) > 2000:
            raise ValueError("Workbook archive is too complex")
        total = 0
        for entry in entries:
            total += entry.file_size
            if (
                entry.file_size > 32 * 1024 * 1024
                or total > 64 * 1024 * 1024
                or entry.file_size > max(entry.compress_size, 1) * 1000
            ):
                raise ValueError("Workbook decompression limit exceeded")
            if entry.compress_type not in (0, 8):
                raise ValueError("Unsupported ZIP compression")
            # ZipFile stops at the declared size: independently verify the actual
            # deflate stream so a forged directory cannot hide expanded bytes.
            offset = entry.header_offset
            if data[offset : offset + 4] != b"PK\x03\x04" or offset + 30 > len(data):
                raise ValueError("Invalid ZIP entry")
            name_size, extra_size = struct.unpack_from("<HH", data, offset + 26)
            start = offset + 30 + name_size + extra_size
            end = start + entry.compress_size
            if end > len(data):
                raise ValueError("Truncated ZIP entry")
            count = 0
            if entry.compress_type == 8:
                decoder = zlib.decompressobj(-15)
                for position in range(start, end, 65536):
                    chunk = data[position : min(position + 65536, end)]
                    count += len(
                        decoder.decompress(chunk, 32 * 1024 * 1024 + 1 - count)
                    )
                    if count > 32 * 1024 * 1024 or decoder.unconsumed_tail:
                        raise ValueError("Workbook decompression limit exceeded")
                if not decoder.eof or decoder.unused_data:
                    raise ValueError("Invalid ZIP deflate stream")
            else:
                count = entry.compress_size
            if count != entry.file_size:
                raise ValueError("Invalid decompressed entry size")
            with archive.open(entry) as stream:
                count = 0
                while chunk := stream.read(65536):
                    count += len(chunk)
                    if count > 32 * 1024 * 1024:
                        raise ValueError("Workbook decompression limit exceeded")
                if count != entry.file_size:
                    raise ValueError("Invalid decompressed entry size")
        return archive
    except zipfile.BadZipFile as error:
        raise ValueError("Invalid XLSX ZIP directory or entry") from error


def parse_excel(data, extension):
    from ssf import SSF

    if extension == ".xlsx":
        import datetime
        import io
        import xml.etree.ElementTree as ET

        import openpyxl
        from openpyxl.utils.cell import coordinate_to_tuple
        from openpyxl.utils.datetime import to_excel

        archive = validate_zip(data)
        book = openpyxl.load_workbook(
            io.BytesIO(data), read_only=True, data_only=True, keep_links=False
        )
        sheet = book.worksheets[0]
        # Read raw numeric values: datetime conversion otherwise loses Excel's serial 60.
        raw_dates, empty_strings = {}, set()
        min_row = min_col = None
        max_row = max_col = 0
        ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
        with archive.open(sheet._worksheet_path) as source:  # type: ignore[attr-defined]  # Read-only worksheet ZIP member.
            for _, element in ET.iterparse(source, events=("end",)):
                if element.tag == ns + "c":
                    row_number, column_number = coordinate_to_tuple(element.get("r"))
                    if row_number > 10001 or column_number > 200:
                        raise ValueError("Worksheet exceeds 10000 rows or 200 columns")
                    min_row = min(min_row or row_number, row_number)
                    min_col = min(min_col or column_number, column_number)
                    max_row = max(max_row, row_number)
                    max_col = max(max_col, column_number)
                    value = element.find(ns + "v")
                    if (
                        element.get("t", "n") == "n"
                        and value is not None
                        and value.text
                    ):
                        raw_dates[element.get("r")] = float(value.text)
                    if element.get("t") in ("str", "inlineStr") and (
                        value is None or not value.text
                    ):
                        empty_strings.add(element.get("r"))
                    element.clear()
                elif element.tag == ns + "row":
                    element.clear()
        archive.close()
        if (sheet.max_row or 0) > 10001 or (sheet.max_column or 0) > 200:
            raise ValueError("Worksheet exceeds 10000 rows or 200 columns")
        has_dimension = sheet.max_row is not None and sheet.max_column is not None
        if has_dimension and (
            max_row > sheet.max_row
            or max_col > sheet.max_column
            or (min_row is not None and min_row < sheet.min_row)
            or (min_col is not None and min_col < sheet.min_column)
        ):
            raise ValueError(
                "Worksheet dimension does not contain its cells; resave the workbook before importing"
            )
        matrix = []
        # Missing/stale dimension metadata must not truncate rows or lose columns
        # that first appear after the header. Supply a fixed, verified range.
        for row in sheet.iter_rows(
            min_row=(sheet.min_row if has_dimension else min_row) or 1,
            min_col=(sheet.min_column if has_dimension else min_col) or 1,
            max_row=max(sheet.max_row or 0, max_row, 1),
            max_col=max(sheet.max_column or 0, max_col, 1),
        ):
            cells = []
            for cell in row:
                value = cell.value
                if isinstance(
                    value,
                    (
                        datetime.datetime,
                        datetime.date,
                        datetime.time,
                        datetime.timedelta,
                    ),
                ):
                    value = (
                        raw_dates[cell.coordinate]
                        if cell.coordinate in raw_dates
                        else to_excel(value, book.epoch)
                    )
                if cell.data_type == "e":
                    value = None
                # Explicit empty strings keep a row, missing cells do not.
                if value is None and (
                    cell.data_type in ("s", "inlineStr")
                    or getattr(cell, "coordinate", None) in empty_strings
                ):
                    value = ""
                # openpyxl's built-in format 14 differs from SheetJS's default.
                fmt = (
                    "m/d/yy"
                    if getattr(cell, "has_style", False)
                    and getattr(getattr(cell, "style_array", None), "numFmtId", None)
                    == 14
                    else cell.number_format
                )
                cells.append((value, fmt))
            matrix.append(cells)
            if len(matrix) > 10001 or len(cells) > 200:
                raise ValueError("Worksheet exceeds 10000 rows or 200 columns")
        date1904 = book.epoch.year == 1904
        book.close()
    else:
        import struct

        import xlrd

        if not (
            data[:2] == b"\xd0\xcf"
            or data[:2] in (b"\x09\x00", b"\x09\x02", b"\x09\x04", b"\x09\x08")
        ):
            raise ValueError("Invalid XLS signature")
        # A standalone BIFF5 worksheet is accepted by the former parser. xlrd
        # requires workbook globals for BIFF5+, so supply a minimal container.
        if (
            data[:2] == b"\x09\x08"
            and len(data) >= 8
            and data[4:8] == b"\x00\x05\x10\x00"
        ):

            def record(code, body):
                return struct.pack("<HH", code, len(body)) + body

            size = struct.unpack_from("<H", data, 2)[0]
            bof = bytearray(data[4 : 4 + size])
            bof[2:4] = b"\x05\x00"
            globals_data = record(0x0809, bof)
            position = 4 + size
            while position + 4 <= len(data):
                code, length = struct.unpack_from("<HH", data, position)
                if code == 0x0042:
                    globals_data += data[position : position + 4 + length]
                    break
                position += 4 + length
            # Default XF for minimal raw worksheets without formatting records.
            globals_data += record(0x00E0, bytes(16))
            name = b"Sheet1"
            offset = len(globals_data) + 4 + 7 + len(name) + 4
            globals_data += record(
                0x0085, struct.pack("<IBBB", offset, 0, 0, len(name)) + name
            ) + record(0x000A, b"")
            data = globals_data + data
        import io

        xls_book = xlrd.open_workbook(
            file_contents=data,
            formatting_info=True,
            on_demand=True,
            logfile=io.StringIO(),
        )
        xls_sheet = xls_book.sheet_by_index(0)
        if xls_sheet.nrows > 10001 or xls_sheet.ncols > 200:
            raise ValueError("Worksheet exceeds 10000 rows or 200 columns")
        first_row, first_col = 0, 0
        position = xls_book._sh_abs_posn[0]  # type: ignore[attr-defined]  # xlrd BIFF record offset.
        book_memory = xls_book.mem
        if book_memory is None:
            raise ValueError("XLS workbook memory is unavailable")
        while position + 4 <= len(book_memory):
            code, length = struct.unpack_from("<HH", book_memory, position)
            if code in (0x0200, 0x0000) and length >= 8:
                if xls_book.biff_version >= 80:
                    first_row, end_row, first_col, end_col = struct.unpack_from(
                        "<IIHH", book_memory, position + 4
                    )
                else:
                    first_row, end_row, first_col, end_col = struct.unpack_from(
                        "<HHHH", book_memory, position + 4
                    )
                if end_row > 10001 or end_col > 200:
                    raise ValueError("Worksheet exceeds 10000 rows or 200 columns")
                break
            position += 4 + length
        matrix = []
        for row_index in range(first_row, xls_sheet.nrows):
            xls_row = xls_sheet.row(row_index)[first_col:]
            xls_cells = []
            for xls_cell in xls_row:
                value = xls_cell.value
                if xls_cell.ctype in (
                    xlrd.XL_CELL_EMPTY,
                    xlrd.XL_CELL_BLANK,
                    xlrd.XL_CELL_ERROR,
                ):
                    value = None
                elif xls_cell.ctype == xlrd.XL_CELL_BOOLEAN:
                    value = bool(value)
                fmt = (
                    xls_book.format_map[
                        xls_book.xf_list[xls_cell.xf_index].format_key
                    ].format_str
                    if xls_cell.xf_index is not None
                    and xls_cell.xf_index < len(xls_book.xf_list)
                    else "General"
                )
                xls_cells.append((value, fmt))
            matrix.append(xls_cells)
        date1904 = bool(xls_book.datemode)
        xls_book.release_resources()
    if not matrix:
        return [], []
    formatter = SSF(date1904=date1904, locale_support=False, errors="raise")

    def header(value, fmt):
        if value is None:
            return "__EMPTY"
        if isinstance(value, bool):
            return "TRUE" if value else "FALSE"
        if isinstance(value, (int, float)):
            return formatter.format(fmt, value)
        return str(value)

    headers = unique_headers([header(v, f) for v, f in matrix[0]])
    rows = [
        dict(zip(headers, [v if v is not None else "" for v, _ in row]))
        for row in matrix[1:]
        if any(v is not None for v, _ in row)
    ]
    return headers if rows else [], rows


def main():
    import json

    data = sys.stdin.buffer.read(10 * 1024 * 1024 + 1)
    if len(data) > 10 * 1024 * 1024:
        raise ValueError("File exceeds 10 MB")
    headers, rows = (
        parse_csv(data) if sys.argv[1] == ".csv" else parse_excel(data, sys.argv[1])
    )
    if len(headers) > 200 or len(rows) > 10000:
        raise ValueError("Import exceeds 10000 rows or 200 columns")
    if any(h in ("__proto__", "constructor", "prototype") for h in headers):
        raise ValueError("Unsafe column name")
    for row in rows:
        for key, value in row.items():
            if isinstance(value, float) and value.is_integer():
                row[key] = int(value)
        if any(js_length(str(value)) > 64000 for value in row.values()):
            raise ValueError("A cell exceeds 64000 characters")
    result = {"headers": headers, "rows": rows}
    encoded = json.dumps(
        result, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    )
    if js_length(encoded) > 8 * 1024 * 1024:
        raise ValueError("Parsed data exceeds 8 MB")
    sys.stdout.buffer.write(('{"result":' + encoded + "}").encode("utf-8"))


if __name__ == "__main__":
    try:
        # XLSX cells use Python scalar types. openpyxl's optional NumPy import
        # otherwise loads native BLAS libraries inside this 128 MiB worker.
        # Disable it only in this standalone process, never in the application.
        sys.modules["numpy"] = None  # type: ignore[assignment]
        memory_guard = constrain_memory()
        main()
    except Exception as error:  # noqa: BLE001 - Fail closed across process/authorization boundaries.
        import json

        message = (
            "Parser exceeded 128 MB memory limit"
            if isinstance(error, MemoryError)
            else str(error)
        )
        sys.stdout.buffer.write(json.dumps({"error": message}).encode("utf-8"))
