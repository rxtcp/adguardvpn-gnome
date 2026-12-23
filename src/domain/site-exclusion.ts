import {cleanCliOutput} from './cli-output.js';

const DOMAIN_LABEL = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
const NUMERIC_ADDRESS = /^\d+(?:\.\d+)+$/;

export function normalizeSiteDomain(input: string): string {
    const domain = input.trim().replace(/\.$/, '');
    if (!domain)
        throw new Error('Enter a domain such as example.com.');
    const labels = domain.split('.');
    if (domain.length > 253 || labels.length < 2 || !labels.every(label => DOMAIN_LABEL.test(label)) ||
        NUMERIC_ADDRESS.test(domain))
        throw new Error('Enter one ASCII domain without a URL, IP address, or wildcard. Use Punycode for international names.');
    return domain.toLowerCase();
}

export type SiteExclusionMode = 'general' | 'selective';

export function parseSiteExclusionMode(output: string): SiteExclusionMode | null {
    const mode = cleanCliOutput(output).trim()
        .match(/^Current exclusion mode is (general|selective)$/i)?.[1]?.toLowerCase();
    return mode === 'general' || mode === 'selective' ? mode : null;
}

export function generalExclusionsContain(output: string, domain: string): boolean {
    const [heading, ...entries] = cleanCliOutput(output).split('\n').map(line => line.trim()).filter(Boolean);
    if (heading?.toLowerCase() !== 'exclusions for general mode:' ||
        !entries.every(entry => /^[\p{L}\p{M}\p{N}.*:\/\[\]-]+$/u.test(entry)))
        throw new Error('Unexpected CLI output for the General exclusion list.');
    return entries.some(entry => entry.toLowerCase().replace(/\.$/, '') === domain);
}
