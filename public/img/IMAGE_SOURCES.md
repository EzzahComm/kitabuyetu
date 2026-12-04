# Image sources

Marketing photos are stored locally so the site never depends on a remote image
request at render time. Pages never import these files directly: every photo is
declared once, by the role it plays, in `components/marketing/photos.ts`. To
replace a photo site-wide, drop the new file here and change that one entry.

The images illustrate products and audiences. They are not customer or partner
claims, and nobody pictured is presented as a Kitabu Yetu user.

## In use

| File                        | Role                 | Source                                     |
| --------------------------- | -------------------- | ------------------------------------------ |
| `kitabu-platform.webp`      | Platform hero        | OpenAI ImageGen, generated for Kitabu Yetu |
| `kitabu-bookkeeper.webp`    | Group bookkeeping    | OpenAI ImageGen, generated for Kitabu Yetu |
| `kitabu-reminders.webp`     | SMS reminders        | OpenAI ImageGen, generated for Kitabu Yetu |
| `kitabu-group-records.webp` | Treasurer records    | OpenAI ImageGen, generated for Kitabu Yetu |
| `kitabu-record-review.webp` | Ledger review        | OpenAI ImageGen, generated for Kitabu Yetu |
| `kitabu-fundraising.webp`   | Mobile contributions | OpenAI ImageGen, generated for Kitabu Yetu |
| `kitabu-enterprise.webp`    | Programme oversight  | OpenAI ImageGen, generated for Kitabu Yetu |

The generated people and scenes are illustrative. Team and testimonial
portraits and partner logos have their own sources and are outside this registry.

## Previously used

- `hero-one.jpg`, `benefit-one.jpg`, and `benefit-two.jpg` had no recorded source.
- `hero-two.jpg` and `fundraise.jpg` were Unsplash photos by Ali Mkumbwa ([street portrait](https://unsplash.com/photos/a-man-walking-down-a-street-while-using-a-cell-phone-8ZyV_nwX5dA), [market portrait](https://unsplash.com/photos/a-woman-standing-in-front-of-a-fruit-stand-holding-a-cell-phone-5dFuO02OHh0)).
- `community-organisation-network.svg` was an original Kitabu Yetu illustration.
