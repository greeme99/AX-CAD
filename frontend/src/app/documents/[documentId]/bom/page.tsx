import ClientPage from "./ClientPage";

export function generateStaticParams() {
  return [{ documentId: "_" }, { documentId: "1" }, { documentId: "2" }];
}

export default function Page({ params }: { params: Promise<{ documentId: string }> }) {
  return <ClientPage params={params} />;
}
