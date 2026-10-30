import NotFound from "./(app)/not-found";

/**
 * An address no route matches: a mistyped or stale URL. Next renders the root not-found for an unmatched URL,
 * inside the root layout only; the (app) group's not-found (`app/(app)/not-found.tsx`) answers notFound() inside
 * the group, where the shell is. The shell cannot wrap this one: it would ask the signed-out to sign in, and for
 * a signed-in role it reads an unknown path as a screen that role may not open. So the same not-found screen
 * (the shared StatusScreen, with "Back to my workspace" to "/", which sends each role to its own landing page)
 * is drawn here on the canvas as the page's main content, where it used to be the framework's bare 404.
 * The response stays a 404; nothing else changes.
 */
export default function RootNotFound() {
  return (
    <main
      id="main-content"
      className="flex min-h-screen flex-col justify-center px-[16px] py-[20px] sm:px-[24px]"
    >
      <NotFound />
    </main>
  );
}
