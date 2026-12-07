import ClientPage from "./ClientPage";

export function generateStaticParams() {
  return [{ projectId: "_" }, { projectId: "1" }, { projectId: "2" }];
}

export default function Page({ params }: { params: Promise<{ projectId: string }> }) {
  return <ClientPage params={params} />;
}
