import ClientPage from "./ClientPage";

export function generateStaticParams() {
  return [{ revisionId: "_" }, { revisionId: "demo" }];
}

export default function Page({ params }: { params: Promise<{ revisionId: string }> }) {
  return <ClientPage params={params} />;
}
