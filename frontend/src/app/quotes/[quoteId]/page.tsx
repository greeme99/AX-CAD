import ClientPage from "./ClientPage";

export function generateStaticParams() {
  return [{ quoteId: "_" }, { quoteId: "1" }];
}

export default function Page({ params }: { params: Promise<{ quoteId: string }> }) {
  return <ClientPage params={params} />;
}
