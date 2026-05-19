import Link from "next/link";

type Props = { params: Promise<{ publicId: string }> };

export default async function ThanksPage({ params }: Props) {
  const { publicId } = await params;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <h1 className="text-2xl font-bold text-teal-800">Thank you!</h1>
      <p className="mt-3 max-w-sm text-stone-600">
        Your feedback helps validate whether this idea is worth building.
      </p>
      <Link href={`/s/${publicId}`} className="mt-6 text-sm text-stone-500 hover:underline">
        Back
      </Link>
    </div>
  );
}
