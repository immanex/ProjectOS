import { useEffect, useLayoutEffect, useRef } from "react";

const NEAR_BOTTOM = 120;

/**
 * Keeps the newest part of a conversation in view as it grows, until the reader scrolls up.
 * Returns a function that starts following again, for when they ask something new.
 */
export function useFollowBottom(active: boolean, content: unknown) {
  const following = useRef(true);

  useEffect(() => {
    const onScroll = () => {
      following.current = document.documentElement.scrollHeight - window.innerHeight - window.scrollY < NEAR_BOTTOM;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useLayoutEffect(() => {
    const { scrollHeight } = document.documentElement;
    if (active && following.current && scrollHeight > window.innerHeight) window.scrollTo({ top: scrollHeight, behavior: "instant" });
  }, [active, content]);

  return () => { following.current = true; };
}
