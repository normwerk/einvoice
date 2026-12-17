# `@normwerk/einvoice-delivery-peppol`

Peppol Access Point delivery provider contract, [Recommand.eu](https://recommand.eu) client (`RecommandDeliveryProvider`), webhook HMAC-SHA256 verification (`verifyRecommandWebhookSignature`), and an in-memory `MockDeliveryProvider` for unit tests.

Part of [normwerk/einvoice](https://github.com/normwerk/einvoice).

## Usage

```ts
import { RecommandDeliveryProvider } from "@normwerk/einvoice-delivery-peppol";

const provider = new RecommandDeliveryProvider({
  apiKey: process.env.RECOMMAND_API_KEY!,
  apiSecret: process.env.RECOMMAND_API_SECRET!,
  companyId: process.env.RECOMMAND_COMPANY_ID!,
});

const receipt = await provider.send({
  ublXml,
  sender: { scheme: "9930", id: "DE123456789" },
  recipient: { scheme: "0208", id: "0123456789" },
  documentKind: "invoice",
  documentNumber: "RE-2026-0001",
});
```

When `checkParticipantBeforeSend` is enabled (the default), `send()` checks participant registration first and returns `{ transmissionId: "", channel: "peppol", status: "not-on-peppol" }` without sending when the recipient is not registered on Peppol (no email fallback).

## Data protection (GDPR / AVV / DPA)

When you enable Peppol delivery, your application sends invoice XML (including buyer name, address, VAT-ID, and Peppol participant identifier) directly from your own server to your configured Peppol Access Point provider. normwerk does not receive, relay, or process any invoice data. As the merchant / controller, you contract directly with your Access Point provider and conclude a Data Processing Agreement (AVV / DPA under Art. 28 GDPR) directly with that provider.

## Commercial support

Commercial support and integration assistance are available at `hello@normwerk.dev`. Looking for production users — share your setup on the pinned ["Who is using this?"](https://github.com/normwerk/einvoice/issues) issue.

## License

MIT — see [`LICENSE`](LICENSE).
