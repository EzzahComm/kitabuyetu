'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth/context';
import { safeLogo } from '@/lib/enterprise-host';
import { PortalMark } from '@/components/enterprise/brand';
import { DomainSettings } from '@/components/enterprise/domain-settings';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { Palette } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { organizationApi } from '@/lib/api/endpoints';
import { enterpriseKeys } from '@/lib/api/enterprise-keys';
import { ApiError } from '@/lib/api/client';

const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;
const DEFAULT_COLOR = '#16a34a';

export default function BrandingPage() {
  const { user } = useAuth();
  const id = user && 'organizationId' in user ? user.organizationId : undefined;
  return id ? <BrandEditor key={id} id={id} /> : <p>Select an organisation to manage its branding.</p>;
}
function BrandEditor({ id }: { id: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data, isLoading, isError } = useQuery({
    queryKey: enterpriseKeys.branding(id),
    queryFn: () => organizationApi.branding(),
  });

  const [logoUrl, setLogoUrl] = useState('');
  const [primaryColor, setPrimaryColor] = useState(DEFAULT_COLOR);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLogoUrl(data.logoUrl ?? '');
    setPrimaryColor(data.primaryColor ?? DEFAULT_COLOR);
  }, [data]);

  const colorValid = HEX_PATTERN.test(primaryColor);
  const logoValid = logoUrl === '' || !!safeLogo(logoUrl);

  const upload = async (file: File) => {
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 4 * 1024 * 1024) throw Error();
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 96 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw Error();
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const result = canvas.toDataURL('image/png');
      if (!safeLogo(result)) throw Error();
      setLogoUrl(result);
    } catch {
      toast({ variant: 'destructive', title: 'Choose a PNG, JPEG or WebP image up to 4 MB.' });
    }
  };
  const save = async () => {
    if (!colorValid) {
      toast({ variant: 'destructive', title: 'Enter a valid hex color, e.g. #16a34a' });
      return;
    }
    if (!logoValid) {
      toast({ variant: 'destructive', title: 'Logo must be a full URL (https://…)' });
      return;
    }
    setSaving(true);
    try {
      await organizationApi.setBranding({
        logoUrl: logoUrl.trim() || null,
        primaryColor: primaryColor.trim() || null,
      });
      toast({ title: 'Branding updated' });
      await qc.invalidateQueries({ queryKey: enterpriseKeys.branding(id) });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Could not save branding',
        description: err instanceof ApiError ? err.message : '',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Branding"
        description="Your logo and brand color, shown across the enterprise portal."
        breadcrumbs={[{ label: 'Portfolio', href: '/enterprise' }, { label: 'Branding' }]}
      />

      {isLoading ? (
        <Skeleton className="h-64 w-full max-w-xl" />
      ) : isError || !data || data.organizationId !== id ? (
        <p>Could not load branding.</p>
      ) : !data.enabled ? (
        <p>White-label branding and custom addresses require Premium+.</p>
      ) : (
        <>
          <Card className="max-w-xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Palette size={16} /> Logo &amp; color
              </CardTitle>
              <CardDescription>
                Upload a PNG, JPEG or WebP up to 4 MB. Your name comes from your organisation profile.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-1.5">
                <Label htmlFor="logoFile">Logo</Label>
                <Input
                  type="file"
                  id="logoFile"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void upload(file);
                    e.target.value = '';
                  }}
                />
                {logoUrl && (
                  <Button variant="outline" onClick={() => setLogoUrl('')}>
                    Remove logo
                  </Button>
                )}
                {!logoUrl.startsWith('data:') && (
                  <details>
                    <summary className="cursor-pointer text-sm">Use an approved HTTPS image host</summary>
                    <Label htmlFor="logoUrl">Logo URL</Label>
                    <Input
                      id="logoUrl"
                      value={logoUrl}
                      onChange={(e) => setLogoUrl(e.target.value)}
                      placeholder="https://example.com/logo.png"
                    />
                    {!logoValid && <p className="text-xs text-destructive">Enter a valid HTTPS image address.</p>}
                  </details>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="primaryColor">Primary color</Label>
                <div className="flex items-center gap-3">
                  <input
                    type="color"
                    value={colorValid ? primaryColor : DEFAULT_COLOR}
                    onChange={(e) => setPrimaryColor(e.target.value)}
                    className="h-10 w-14 cursor-pointer rounded-md border border-input bg-background"
                    aria-label="Pick primary color"
                  />
                  <Input
                    id="primaryColor"
                    value={primaryColor}
                    onChange={(e) => setPrimaryColor(e.target.value)}
                    placeholder="#16a34a"
                    className="max-w-[140px] font-mono"
                  />
                </div>
                {!colorValid && <p className="text-xs text-destructive">Must be a hex color like #16a34a</p>}
              </div>

              <div className="rounded-lg border p-4">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Preview</p>
                <PortalMark brand={{ name: data.name, logoUrl, primaryColor }} />
              </div>
              <Button onClick={save} loading={saving} disabled={!colorValid || !logoValid}>
                Save branding
              </Button>
            </CardContent>
          </Card>
          <DomainSettings organizationId={id} />
          <Link className="underline" href="/enterprise/website">
            Manage website, events and products →
          </Link>
        </>
      )}
    </div>
  );
}
