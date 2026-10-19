/**
 * Browser-evaluated, content-free geometry for one bounded collection batch.
 * Keep this function self-contained: Playwright serializes it without imports.
 */
export function collectionScrollGeometry({ source, requestedOffset, observeOnly = false, waitForReady = false }) {
  const selectors = source === "xiaohongshu"
    ? ".note-scroller, .comments-container"
    : source === "zhihu" ? ".Comments-container" : null;
  if (!selectors || !Number.isFinite(requestedOffset) || requestedOffset < 0) {
    throw new Error("Invalid collection scroll request");
  }
  const rendered = element => {
    if (!(element instanceof HTMLElement) || !element.getClientRects().length) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" && !["hidden", "collapse"].includes(style.visibility);
  };
  if (waitForReady) {
    // Read-only polling must stop at a gate before inspecting scroll readiness.
    const text = (document.body?.innerText || "").slice(0, 5000);
    if (/安全验证|请完成验证|访问过于频繁|验证码|unusual traffic|verify you are human/i.test(text)) return { status: "blocked" };
    if ([".SignFlow", ".login-container", ".login-modal"].some(selector => [...document.querySelectorAll(selector)].some(rendered))) return { status: "needs_login" };
  }
  const candidates = [...document.querySelectorAll(selectors)];
  const index = candidates.findIndex(element => rendered(element)
    && element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 1
    && ["auto", "scroll", "overlay"].includes(getComputedStyle(element).overflowY));
  let target = index >= 0 ? candidates[index] : null;
  let targetKind = target ? "platform_container" : "none";
  if (!target) {
    const root = document.scrollingElement;
    const rootLocked = [root, document.body].filter(Boolean).some(element =>
      ["hidden", "clip"].includes(getComputedStyle(element).overflowY));
    if (rendered(root) && root.clientHeight > 0 && !rootLocked) {
      target = root;
      targetKind = "document";
    }
  }
  const initialOffset = target ? Math.max(0, Number(target.scrollTop) || 0) : 0;
  let movementError = false;
  if (target && !observeOnly && !waitForReady) {
    try {
      // Avoid CSS smooth scrolling leaving a cursor ahead of the observed page.
      target.scrollTo({ top: requestedOffset, left: target.scrollLeft, behavior: "instant" });
    } catch { movementError = true; }
  }
  const appliedOffset = target ? Math.max(0, Number(target.scrollTop) || 0) : 0;
  const clientHeight = target ? Math.max(0, Number(target.clientHeight) || 0) : 0;
  const scrollHeight = target ? Math.max(0, Number(target.scrollHeight) || 0) : 0;
  const maxOffset = Math.max(0, scrollHeight - clientHeight);
  const geometry = {
    targetKind, candidateIndex: index, requestedOffset, initialOffset, appliedOffset,
    clientHeight, scrollHeight, maxOffset,
    remaining: Math.max(0, maxOffset - appliedOffset), movementError,
  };
  if (waitForReady) {
    const contentSelectors = source === "xiaohongshu"
      ? "#detail-desc, .note-content .desc, .note-content .note-text"
      : ".AnswerItem, .Post-RichText, .QuestionHeader";
    const platformRendered = candidates.some(rendered)
      || [...document.querySelectorAll(contentSelectors)].some(rendered);
    const ready = targetKind === "platform_container"
      || targetKind === "document" && platformRendered && maxOffset > 1;
    return ready && maxOffset >= requestedOffset - 1 ? { status: "ready", geometry } : false;
  }
  return geometry;
}

/** One bounded, read-only initialization wait. No retry or navigation. */
export async function waitForCollectionScroll(page, { source, requestedOffset }) {
  let handle;
  try {
    handle = await page.waitForFunction(collectionScrollGeometry,
      { source, requestedOffset, observeOnly: true, waitForReady: true },
      { polling: 100, timeout: 6000 });
    return await handle.jsonValue();
  } catch (error) {
    if (error?.name === "TimeoutError") return { status: "timed_out" };
    throw error;
  } finally { await handle?.dispose(); }
}

/** A cursor is a next requested offset, never a claim of new or complete evidence. */
export function collectionScrollContinuation(attempted, settled, readiness) {
  const stop = (reason, limitation) => ({ continuation: undefined, reason, limitation });
  if (readiness && readiness.status !== "ready") {
    return stop("scroll_readiness_timeout", "A scroll-ready platform container did not appear within the bounded six-second wait; rendered material may be retained, but automatic continuation stopped.");
  }
  const valid = value => value && ["requestedOffset", "initialOffset", "appliedOffset", "clientHeight", "scrollHeight", "maxOffset", "remaining"]
    .every(key => Number.isFinite(value[key]) && value[key] >= 0);
  if (!valid(attempted) || !valid(settled)) {
    return stop("invalid_geometry", "Scroll geometry could not be verified; automatic continuation stopped.");
  }
  if (attempted.targetKind === "none" || settled.targetKind === "none") {
    return stop("no_scrollable_container", "No rendered, accessible scroll container was found; automatic continuation stopped.");
  }
  if (attempted.targetKind !== settled.targetKind || attempted.candidateIndex !== settled.candidateIndex) {
    return stop("scroll_target_changed", "The scroll container changed during collection; automatic continuation stopped.");
  }
  if (attempted.movementError) {
    return stop("scroll_failed", "The requested scroll could not be applied; automatic continuation stopped.");
  }
  const tolerance = 1;
  const requested = attempted.requestedOffset;
  if (requested > attempted.maxOffset + tolerance && settled.appliedOffset < requested - tolerance) {
    return stop("requested_offset_clamped", "The requested offset exceeded the page's currently rendered scroll range and was clamped; automatic continuation stopped. Reopened pages may not retain previously loaded content.");
  }
  if (settled.requestedOffset !== requested || Math.abs(settled.appliedOffset - requested) > tolerance) {
    if (requested > attempted.initialOffset + tolerance && settled.appliedOffset <= attempted.initialOffset + tolerance) {
      return stop("no_forward_progress", "The requested scroll made no observed forward progress; automatic continuation stopped.");
    }
    return stop("requested_offset_not_reached", "The observed scroll did not reach the requested offset; automatic continuation stopped.");
  }
  // A reopened page may restore to the same or a higher offset. Reaching this
  // batch's requested cursor is what matters, not movement from that restored position.
  if (settled.remaining <= tolerance) {
    return stop("rendered_scroll_end", "The end of the currently rendered scroll range is not proof of complete platform coverage.");
  }
  const nextOffset = Math.min(settled.maxOffset, settled.appliedOffset + Math.max(400, settled.clientHeight - 150));
  if (nextOffset <= requested + tolerance || nextOffset <= settled.appliedOffset + tolerance) {
    return stop("no_forward_progress", "No further scroll offset can be reached in the rendered range; automatic continuation stopped.");
  }
  return {
    continuation: { offset: nextOffset }, reason: "continuation_available",
    limitation: "Another bounded scroll is available; this does not establish new evidence or complete platform coverage.",
  };
}
