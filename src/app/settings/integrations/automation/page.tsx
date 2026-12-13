import { redirectToPanel } from "../_components/redirect-to-panel";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return redirectToPanel("automation", searchParams);
}
