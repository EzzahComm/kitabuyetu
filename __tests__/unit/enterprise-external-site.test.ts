import {
  externalSiteCorsOrigin,
  externalSiteHostnames,
  externalSiteOrganization,
} from '@/lib/enterprise-external-site';

const hostname = 'studio.example.org';
const id = '63567168-974a-42ad-8179-418ae3d0c88d';
const pair = `${hostname}=${id}`;

describe('external Enterprise site opt-in', () => {
  it('requires an exact configured hostname and UUID', () => {
    expect(externalSiteOrganization(hostname, pair)).toBe(id);
    expect(externalSiteOrganization(hostname, `other.example.org=${id}, ${pair}`)).toBe(id);
    expect(externalSiteOrganization('other.example.org', pair)).toBeNull();
    expect(externalSiteOrganization(hostname, '')).toBeNull();
    expect(externalSiteOrganization(hostname.toUpperCase(), pair)).toBeNull();
    expect(externalSiteOrganization(`https://${hostname}`, pair)).toBeNull();
  });
  it('allows CORS only for the precise HTTPS website origin', () => {
    expect(externalSiteCorsOrigin(hostname, `https://${hostname}`)).toBe(`https://${hostname}`);
    for (const origin of [
      null,
      'null',
      `http://${hostname}`,
      `https://${hostname}:8443`,
      `https://${hostname}/`,
      `https://${hostname}.evil.org`,
      'https://other.example.org',
    ]) {
      expect(externalSiteCorsOrigin(hostname, origin)).toBeNull();
    }
    expect(externalSiteCorsOrigin('https://invalid', 'https://https://invalid')).toBeNull();
  });
  it('fails closed for duplicates or malformed mappings', () => {
    expect(externalSiteOrganization(hostname, `${pair},${pair}`)).toBeNull();
    expect(externalSiteOrganization(hostname, `${pair},${hostname.toUpperCase()}=${id}`)).toBeNull();
    expect(externalSiteOrganization(hostname, `${hostname}=nope`)).toBeNull();
    expect(externalSiteOrganization(hostname, `${pair}=unexpected`)).toBeNull();
    expect(externalSiteOrganization(hostname, `${hostname.toUpperCase()}=${id}`)).toBeNull();
  });
});

it('lists only exact valid, unambiguous configured addresses for a specific organization', () => {
  expect(externalSiteHostnames(id, pair)).toEqual([hostname]);
  expect(externalSiteHostnames(id, pair + ',' + pair)).toEqual([]);
  expect(externalSiteHostnames(id, pair + ',' + hostname.toUpperCase() + '=' + id)).toEqual([]);
  expect(externalSiteHostnames('63567168-974a-42ad-8179-418ae3d0c88e', pair)).toEqual([]);
  expect(externalSiteHostnames(id, pair + ',https://other.example.org=' + id)).toEqual([hostname]);
});
