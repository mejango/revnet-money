import { createContext, useContext, useEffect, useRef, useState } from "react";

/** Whether the transaction review is open; null where no review surface is mounted. */
export const ReviewOpenContext = createContext<boolean | null>(null);

/**
 * The review comes first: a write that opens its own review shows only a wait until that review has
 * been answered, so the summary is read once (in the review) and the progress follows. True from a
 * progress opening until its review closes; never true where no review surface is mounted.
 */
export function useAwaitingReview(open: boolean): boolean {
  const reviewOpen = useContext(ReviewOpenContext);
  const sawReview = useRef(false);
  const [reviewed, setReviewed] = useState(false);
  useEffect(() => {
    if (!open) {
      sawReview.current = false;
      setReviewed(false);
    } else if (reviewOpen) sawReview.current = true;
    else if (sawReview.current) setReviewed(true);
  }, [open, reviewOpen]);
  return reviewOpen !== null && !reviewed;
}
