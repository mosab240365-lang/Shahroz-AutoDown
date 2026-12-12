import type { Rights, RightsPolicy, RightsStatus } from '../types';

export function stripHtml(s: string | undefined): string {
  return (s ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parses a Creative Commons / public domain license code (e.g. "cc-by-sa-4.0", "by-nc", "pdm", "CC0"). */
export function rightsFromLicenseCode(code: string, version = '', licenseUrl?: string): Pick<Rights, 'status' | 'license' | 'commercialUse' | 'modification' | 'attributionRequired' | 'licenseUrl'> {
  const c = code.toLowerCase().replace(/\s+/g, '-');
  const v = version ? ` ${version}` : (c.match(/(\d\.\d)/)?.[1] ? ` ${c.match(/(\d\.\d)/)![1]}` : '');
  const mk = (status: RightsStatus, license: string, commercial: Rights['commercialUse'], mod: Rights['modification'], attr: boolean) => ({
    status,
    license,
    commercialUse: commercial,
    modification: mod,
    attributionRequired: attr,
    licenseUrl,
  });
  if (/^(pdm|pd|public-domain|publicdomain)|public domain|^pd-/.test(c)) return mk('public_domain', 'Public Domain', 'yes', 'yes', false);
  if (/cc0|cc-zero/.test(c)) return mk('cc0', 'CC0 1.0', 'yes', 'yes', false);
  const nc = /nc/.test(c.replace(/^cc-?/, ''));
  const nd = /nd/.test(c.replace(/^cc-?/, ''));
  const sa = /sa/.test(c.replace(/^cc-?/, ''));
  if (/(^|-)by/.test(c) || /^cc-by|^by/.test(c)) {
    if (nc && nd) return mk('cc_by_nc_nd', `CC BY-NC-ND${v}`, 'no', 'no', true);
    if (nc && sa) return mk('cc_by_nc_sa', `CC BY-NC-SA${v}`, 'no', 'yes', true);
    if (nc) return mk('cc_by_nc', `CC BY-NC${v}`, 'no', 'yes', true);
    if (nd) return mk('cc_by_nd', `CC BY-ND${v}`, 'yes', 'no', true);
    if (sa) return mk('cc_by_sa', `CC BY-SA${v}`, 'yes', 'yes', true);
    return mk('cc_by', `CC BY${v}`, 'yes', 'yes', true);
  }
  return mk('unknown', code || 'Unknown', 'unknown', 'unknown', true);
}

export function makeRights(partial: Partial<Rights> & Pick<Rights, 'status' | 'license'>, creator: string, title: string, sourceUrl: string): Rights {
  const attributionRequired = partial.attributionRequired ?? !['public_domain', 'cc0', 'us_government', 'no_known_restrictions', 'stock_license', 'generated'].includes(partial.status);
  const base = `“${title}”${creator ? ` by ${creator}` : ''}`;
  const attributionText =
    partial.attributionText ??
    (partial.status === 'public_domain' || partial.status === 'cc0'
      ? `${base} — ${partial.license} — ${sourceUrl}`
      : `${base} — licensed under ${partial.license}${partial.licenseUrl ? ` (${partial.licenseUrl})` : ''} — ${sourceUrl}`);
  return {
    commercialUse: 'unknown',
    modification: 'unknown',
    ...partial,
    attributionRequired,
    attributionText,
  };
}

const COMMERCIAL_OK: RightsStatus[] = ['public_domain', 'cc0', 'cc_by', 'cc_by_sa', 'cc_by_nd', 'no_known_restrictions', 'us_government', 'stock_license', 'generated'];
const NONCOMMERCIAL_OK: RightsStatus[] = [...COMMERCIAL_OK, 'cc_by_nc', 'cc_by_nc_sa', 'cc_by_nc_nd'];
const PD_ONLY: RightsStatus[] = ['public_domain', 'cc0', 'no_known_restrictions', 'us_government', 'generated'];

/** Mandatory rights filter applied before any automatic download. */
export function isEligible(r: Rights, policy: RightsPolicy): boolean {
  if (r.status === 'unknown') return false;
  if (policy === 'public_domain_only') return PD_ONLY.includes(r.status);
  if (policy === 'noncommercial') return NONCOMMERCIAL_OK.includes(r.status);
  // Commercial (monetised YouTube): must allow commercial use; ND content is excluded because
  // documentary editing (cropping/trimming/zooming) is a modification.
  return COMMERCIAL_OK.includes(r.status) && r.status !== 'cc_by_nd' && r.commercialUse !== 'no';
}

export function rightsLabel(r: Rights): string {
  switch (r.status) {
    case 'public_domain':
      return 'Public domain';
    case 'cc0':
      return 'CC0';
    case 'no_known_restrictions':
      return 'No known restrictions';
    case 'us_government':
      return 'US Government work';
    case 'stock_license':
      return r.license;
    case 'generated':
      return 'Generated (original)';
    case 'unknown':
      return 'Unclear — review';
    default:
      return r.license;
  }
}
