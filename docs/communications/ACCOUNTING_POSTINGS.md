# Platform accounting

`communications.postings` projects balanced debit and credit pairs from the immutable ledger in KES mills. Each amount has both accounts. Each ledger ID is the stable source reference. Never sum a journal import and its source as separate sales.

| Event                      | Debit                   | Credit                     |     Example KES |
| -------------------------- | ----------------------- | -------------------------- | --------------: |
| Verified purchase          | Collections clearing    | Customer prepaid liability |           1,000 |
| Charge excluding sales tax | Prepaid liability       | Messaging revenue          |             100 |
| Sales tax component        | Prepaid liability       | Tax payable                |   As configured |
| Estimated cost             | Delivery expense        | Provider payable           |              52 |
| External refund confirmed  | Prepaid liability       | Collections clearing       |  Refunded value |
| Charge reversed            | Revenue and tax payable | Prepaid liability          | Original charge |
| Promotion authorized       | Promotion expense       | Promotional credit         |   Awarded value |

Reservation and release reclassify available and held liability without recognizing income. Charge reversals retain the provider expense until a supplier credit is verified. Compare estimated costs with invoices before closing. Supplier settlement and tax remittance need separate finance review.

The dashboard shows net revenue, estimated expense and gross profit for the current Nairobi month, plus point-in-time liability. Program usage counts once against the sponsoring wallet. Group contribution or savings reports receive no posting. Tenant books need a separately approved source of cash and mapping. No entries are fabricated in those books.
