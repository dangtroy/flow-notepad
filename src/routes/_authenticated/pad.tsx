import { createFileRoute, redirect } from "@tanstack/react-router";

/** The pad is the home page now; old links to /pad land there. */
export const Route = createFileRoute("/_authenticated/pad")({
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
});
