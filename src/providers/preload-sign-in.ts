"use client";

/**
 * Fetch the sign-in sheet as a pointer lands on a sign-in control, so the click
 * has nothing left to wait for. Repeat calls are free: the import cache dedupes
 * them.
 */
export function preloadSignIn() {
  void import("./SignInSheet");
}
