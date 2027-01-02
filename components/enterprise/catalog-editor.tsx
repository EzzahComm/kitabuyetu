'use client';
import { useState } from 'react';
import { adminApi } from '@/lib/api/client';
import { shopBase } from '@/lib/enterprise-shop';
import { getErrorMessage } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import type { Site, Product } from '@/lib/enterprise-site';

export function CatalogEditor({
  site,
  edit,
  shopPath,
  published,
}: {
  shopPath?: string;
  published?: Site | null;
  site: Site;
  edit: (patch: Partial<Site>) => void;
}) {
  const [notice, report] = useState('');
  const [busy, uploading] = useState(false);
  async function upload(i: number, file: File) {
    if (!shopPath) return;
    if (file.size > 2097152) {
      report('Select a photo under 2 MB.');
      return;
    }
    uploading(true);
    report('Uploading photo…');
    try {
      const photo = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1]);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
      });
      const { url } = await adminApi.post<{ url: string }>(shopPath, { photo });
      update(i, { photo: url });
      report('Photo uploaded. Publish to display it on the shop.');
    } catch (e) {
      report(getErrorMessage(e));
    } finally {
      uploading(false);
    }
  }
  const products = site.products ?? [];
  function update(index: number, patch: Partial<Product>) {
    edit({ products: products.map((p, i) => (index === i ? { ...p, ...patch } : p)) });
  }
  return (
    <>
      <label>
        Public WhatsApp number (optional)
        <Input
          type="tel"
          placeholder="+254…"
          value={site.whatsapp ?? ''}
          onChange={(e) => edit({ whatsapp: e.target.value })}
        />
      </label>
      <p>
        Leave blank to display prices without enquiries. Prices apply only to this website. Add a separate listing for
        each size or option.
      </p>
      {shopPath && (
        <>
          <p>
            Stock counts apply to online orders. Publish to update the shop. A count of zero stops orders. Use a
            separate listing for each size.
          </p>
          <p role="status">{notice}</p>
        </>
      )}
      <fieldset disabled={busy} className="grid gap-4">
        {products.map((item, i) => (
          <fieldset key={i} className="grid min-w-0 gap-3 rounded-xl border p-4 sm:grid-cols-2">
            <legend>Product {i + 1}</legend>
            <label>
              Product or service
              <Input maxLength={80} value={item.name} onChange={(e) => update(i, { name: e.target.value })} />
            </label>
            <label>
              Price (KES)
              <Input
                inputMode="decimal"
                placeholder="0.00"
                value={item.price}
                onChange={(e) => update(i, { price: e.target.value })}
              />
            </label>
            <label>
              Description
              <Input
                maxLength={160}
                value={item.description}
                onChange={(e) => update(i, { description: e.target.value })}
              />
            </label>
            <label>
              Photo URL (approved HTTPS host)
              <Input value={item.photo} onChange={(e) => update(i, { photo: e.target.value })} />
            </label>
            {shopPath && (
              <>
                <label>
                  Stock on hand
                  <Input
                    type="number"
                    min={0}
                    max={999999}
                    value={item.inventory?.stock ?? ''}
                    onChange={(e) =>
                      update(i, {
                        inventory: { id: item.inventory?.id ?? crypto.randomUUID(), stock: Number(e.target.value) },
                      })
                    }
                  />
                </label>
                <label>
                  Upload approved photo (up to 2 MB)
                  <Input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void upload(i, f);
                      e.target.value = '';
                    }}
                  />
                </label>
              </>
            )}
            <label className="flex gap-2 items-center">
              <input
                type="checkbox"
                checked={item.available}
                onChange={(e) => update(i, { available: e.target.checked })}
              />
              Available
            </label>
            <Button variant="outline" onClick={() => edit({ products: products.filter((_, j) => j !== i) })}>
              Remove product
            </Button>
          </fieldset>
        ))}
        <div>
          <Button
            variant="outline"
            disabled={products.length >= 50}
            onClick={() =>
              edit({
                products: [
                  ...products,
                  {
                    name: '',
                    price: '',
                    description: '',
                    photo: '',
                    available: true,
                    ...(shopPath ? { inventory: { id: crypto.randomUUID(), stock: 0 } } : {}),
                  },
                ],
              })
            }
          >
            Add product
          </Button>
        </div>
      </fieldset>
      {shopPath &&
        published?.products?.map((p) => {
          if (!p.inventory || !p.available || !p.inventory.stock) return null;
          const link = shopBase + '/?sku=' + p.inventory.id;
          return (
            <div key={p.inventory.id} className="flex flex-wrap gap-4 border-t py-3">
              <strong>
                Share published listing · {p.name} · KES {p.price}
              </strong>
              <a
                className="underline"
                target="_blank"
                rel="noopener noreferrer"
                href={
                  'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(link + '&utm_source=facebook')
                }
              >
                Facebook ↗
              </a>
              <a
                className="underline"
                target="_blank"
                rel="noopener noreferrer"
                href={
                  'https://wa.me/?text=' +
                  encodeURIComponent(p.name + ' · KES ' + p.price + ' · ' + link + '&utm_source=whatsapp')
                }
              >
                WhatsApp ↗
              </a>
            </div>
          );
        })}
    </>
  );
}
