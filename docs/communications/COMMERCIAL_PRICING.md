# Commercial pricing

The launch simulation in `lib/messaging/whatsapp-cost-simulation.ts` is isolated from the verified rate registry. No rate is seeded. Subscriptions, included SMS and negotiated agreements remain unchanged.

## Approving a rate

A super administrator opens **Communications → Publish a verified Kenya price**. Verify the exact sender account, Kenya destination, category and contract tier. Enter a unique version, source reference, effective window in East Africa Time, minimum volume, optional contracting organization, FX reference and tax policy. Do not paste credentials or URLs containing access parameters. The application requires explicit attestation. It does not check the rate card automatically.

Inputs are USD millionths per message and KES millionths per USD. Multiply and divide by 1,000,000,000, rounding up to whole KES mills. Add direct costs in mills. For KES contracts the API accepts only conversion at par. Apply a fixed net price, additive cents, a percentage markup or a target margin. Markup multiplies cost by (10,000 + basis points) / 10,000. Margin multiplies cost by 10,000 / (10,000 − basis points). Round up to cents. Reject a fixed price below cost or floor. Raise calculated prices to at least the floor. Round sales tax up per message, then enforce the gross ceiling.

The most specific organization, largest eligible quantity tier and latest effective version win, in that order. The quote references immutable rules and retains unit charge, sales tax and estimated expense. An expired version cannot authorize a new send. Only Kenya mobile destinations are supported. A new price cannot increase an existing hold.

## Simulation

| Category       | Monthly quantity | Unit KES | Cost KES |
| -------------- | ---------------: | -------: | -------: |
| Utility        |              300 |     1.00 |    0.520 |
| Authentication |               30 |     1.00 |    0.520 |
| Marketing      |               10 |     4.50 |    2.925 |

For 340 billable deliveries the model yields KES 375.00 revenue, 200.85 cost and 174.15 gross profit, a 46.44% margin. For 500 groups the monthly figures are 187,500, 100,425 and 87,075, respectively. Annual gross profit is 1,044,900. Margin is undefined at zero revenue. Provider-free and inbound messages have zero selling price. Billable service pricing is available for simulation only.

Review [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/) and [rate cards](https://business.whatsapp.com/products/platform-pricing) before each activation. The December 2026 research placed Kenya in Rest of Africa. Revalidate service-window changes, free entry points, shared sender allowances, volume tiers and authentication eligibility. Never allocate a shared allowance per customer. Only a provider-confirmed pricing outcome can release a free delivery.
