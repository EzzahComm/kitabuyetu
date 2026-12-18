'use client';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import type { Site, Product } from '@/lib/enterprise-site';

export function CatalogEditor({ site, edit }: { site: Site; edit: (patch: Partial<Site>) => void }) {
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
            edit({ products: [...products, { name: '', price: '', description: '', photo: '', available: true }] })
          }
        >
          Add product
        </Button>
      </div>
    </>
  );
}
