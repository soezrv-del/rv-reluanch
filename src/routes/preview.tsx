import { createFileRoute } from "@tanstack/react-router";
import { AccessProvider } from "@/components/access/AccessProvider";
import { NdaGate } from "@/components/access/NdaGate";
import { PreviewAskApp } from "@/components/preview/PreviewAskApp";

export const Route = createFileRoute("/preview")({
  component: PreviewPage,
});

function PreviewPage() {
  return (
    <NdaGate>
      <AccessProvider>
        <PreviewAskApp />
      </AccessProvider>
    </NdaGate>
  );
}
