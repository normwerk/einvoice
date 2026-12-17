import {
  api,
  Badge,
  Button,
  defineDashboardExtension,
  LS_KEY_SELECTED_CHANNEL_TOKEN,
  LS_KEY_SESSION_TOKEN,
} from "@vendure/dashboard";
import { Download, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

interface EinvoiceDocumentItem {
  readonly id: string;
  readonly orderId: string;
  readonly fulfillmentId: string | null;
  readonly refundId: string | null;
  readonly documentNumber: string;
  readonly type: string;
  readonly format: string;
  readonly profile: string;
  readonly noticeCode: string | null;
  readonly deliveryStatus: string | null;
  readonly deliveryTransmissionId: string | null;
  readonly hasPdf: boolean;
  readonly createdAt: string;
}

interface EinvoiceRefusalItem {
  readonly id: string;
  readonly orderId: string;
  readonly fulfillmentId: string | null;
  readonly refundId: string | null;
  readonly code: string;
  readonly reason: string;
  readonly createdAt: string;
}

const ORDER_EINVOICES_QUERY = `
  query OrderEinvoiceDetails($orderId: ID!) {
    einvoiceDocuments(orderId: $orderId) {
      id
      orderId
      fulfillmentId
      refundId
      documentNumber
      type
      format
      profile
      noticeCode
      deliveryStatus
      deliveryTransmissionId
      hasPdf
      createdAt
    }
    einvoiceRefusals(orderId: $orderId) {
      id
      orderId
      fulfillmentId
      refundId
      code
      reason
      createdAt
    }
  }
`;

const RETRY_FULFILLMENT_MUTATION = `
  mutation RetryEinvoiceFulfillment($fulfillmentId: ID!) {
    retryEinvoiceFulfillment(fulfillmentId: $fulfillmentId) {
      success
      documentNumber
      errorCode
      message
    }
  }
`;

const RETRY_REFUND_MUTATION = `
  mutation RetryEinvoiceRefund($refundId: ID!) {
    retryEinvoiceRefund(refundId: $refundId) {
      success
      documentNumber
      errorCode
      message
    }
  }
`;

async function downloadArtifact(
  documentId: string,
  artifact: "xml" | "pdf",
  filename: string,
): Promise<void> {
  const headers = new Headers();
  const sessionToken = localStorage.getItem(LS_KEY_SESSION_TOKEN);
  const channelToken = localStorage.getItem(LS_KEY_SELECTED_CHANNEL_TOKEN);
  if (sessionToken) {
    headers.set("Authorization", `Bearer ${sessionToken}`);
  }
  if (channelToken) {
    headers.set("vendure-token", channelToken);
  }
  const response = await fetch(
    `/einvoice-admin/documents/${encodeURIComponent(documentId)}/${artifact}`,
    {
      method: "GET",
      headers,
      credentials: "include",
    },
  );
  if (!response.ok) {
    throw new Error(`Download failed (${response.status})`);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function EinvoiceOrderBlock({ orderId }: { readonly orderId: string }) {
  const [documents, setDocuments] = useState<EinvoiceDocumentItem[]>([]);
  const [refusals, setRefusals] = useState<EinvoiceRefusalItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.query<
        {
          einvoiceDocuments: EinvoiceDocumentItem[];
          einvoiceRefusals: EinvoiceRefusalItem[];
        },
        { orderId: string }
      >(ORDER_EINVOICES_QUERY, { orderId });
      setDocuments(data.einvoiceDocuments ?? []);
      setRefusals(data.einvoiceRefusals ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load e-invoices");
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRetry = useCallback(
    async (refusal: EinvoiceRefusalItem) => {
      setRetryingKey(refusal.id);
      setError(null);
      try {
        if (refusal.fulfillmentId !== null) {
          await api.mutate(RETRY_FULFILLMENT_MUTATION, {
            fulfillmentId: refusal.fulfillmentId,
          });
        } else if (refusal.refundId !== null) {
          await api.mutate(RETRY_REFUND_MUTATION, {
            refundId: refusal.refundId,
          });
        }
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Retry failed");
      } finally {
        setRetryingKey(null);
      }
    },
    [load],
  );

  if (loading) {
    return <div className="text-sm text-muted-foreground">Loading e-invoices…</div>;
  }

  if (error !== null) {
    return <div className="text-sm text-destructive">{error}</div>;
  }

  if (documents.length === 0 && refusals.length === 0) {
    return (
      <div className="text-sm text-muted-foreground">
        No e-invoices issued yet. Documents are generated when a fulfillment ships.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {documents.map((doc) => (
        <div key={doc.id} className="rounded-md border p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-sm">{doc.documentNumber}</span>
            <Badge variant="outline">
              {doc.type === "credit-note" ? "Credit note" : "Invoice"} · {doc.profile}
            </Badge>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
            <span>Format: {doc.format.toUpperCase()}</span>
            {doc.noticeCode !== null && <span>· Notice: {doc.noticeCode}</span>}
            {doc.deliveryStatus !== null && <span>· Peppol: {doc.deliveryStatus}</span>}
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void downloadArtifact(doc.id, "xml", `${doc.documentNumber}.xml`);
              }}
            >
              <Download className="w-3.5 h-3.5 mr-1" />
              XML
            </Button>
            {doc.hasPdf && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void downloadArtifact(doc.id, "pdf", `${doc.documentNumber}.pdf`);
                }}
              >
                <Download className="w-3.5 h-3.5 mr-1" />
                PDF/A-3
              </Button>
            )}
          </div>
        </div>
      ))}
      {refusals.map((refusal) => (
        <div key={refusal.id} className="rounded-md border border-destructive/40 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Badge variant="destructive">{refusal.code}</Badge>
            {(refusal.fulfillmentId !== null || refusal.refundId !== null) && (
              <Button
                variant="outline"
                size="sm"
                disabled={retryingKey === refusal.id}
                onClick={() => {
                  void handleRetry(refusal);
                }}
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1" />
                Retry
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{refusal.reason}</p>
        </div>
      ))}
    </div>
  );
}

function EinvoiceActionBarButton({ orderId }: { readonly orderId: string }) {
  const [busy, setBusy] = useState(false);

  const handleDownloadLatest = useCallback(async () => {
    setBusy(true);
    try {
      const data = await api.query<
        { einvoiceDocuments: EinvoiceDocumentItem[] },
        { orderId: string }
      >(ORDER_EINVOICES_QUERY, { orderId });
      const latest = data.einvoiceDocuments?.at(-1);
      if (latest !== undefined) {
        const artifact = latest.hasPdf ? "pdf" : "xml";
        await downloadArtifact(latest.id, artifact, `${latest.documentNumber}.${artifact}`);
      }
    } finally {
      setBusy(false);
    }
  }, [orderId]);

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => {
        void handleDownloadLatest();
      }}
    >
      <Download className="w-4 h-4 mr-1.5" />
      E-Invoice
    </Button>
  );
}

defineDashboardExtension({
  pageBlocks: [
    {
      id: "einvoice-documents",
      title: "E-Invoices",
      location: {
        pageId: "order-detail",
        column: "side",
        position: {
          blockId: "tax-summary",
          order: "after",
        },
      },
      requiresPermission: "ReadOrder",
      component: ({ context }) => {
        const orderId = context.entity?.["id"] as string | undefined;
        if (!orderId) return null;
        return <EinvoiceOrderBlock orderId={orderId} />;
      },
    },
  ],
  actionBarItems: [
    {
      id: "einvoice-download-action",
      pageId: "order-detail",
      position: {
        itemId: "order-state-control",
        order: "before",
      },
      requiresPermission: "ReadOrder",
      component: ({ context }) => {
        const orderId = context.entity?.["id"] as string | undefined;
        if (!orderId) return null;
        return <EinvoiceActionBarButton orderId={orderId} />;
      },
    },
  ],
});
