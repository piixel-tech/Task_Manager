/** Countries for phone numbers: the dialling code and how many digits a number has (without the code or a leading 0). */
export interface Country {
  /** ISO 3166-1 alpha-2, also the flag. */
  code: string;
  name: string;
  /** Dialling code without the "+". */
  dial: string;
  min: number;
  max: number;
}

export const COUNTRIES: Country[] = [
  { code: 'IN', name: 'India', dial: '91', min: 10, max: 10 },
  { code: 'US', name: 'United States', dial: '1', min: 10, max: 10 },
  { code: 'CA', name: 'Canada', dial: '1', min: 10, max: 10 },
  { code: 'GB', name: 'United Kingdom', dial: '44', min: 10, max: 10 },
  { code: 'AE', name: 'United Arab Emirates', dial: '971', min: 9, max: 9 },
  { code: 'SA', name: 'Saudi Arabia', dial: '966', min: 9, max: 9 },
  { code: 'QA', name: 'Qatar', dial: '974', min: 8, max: 8 },
  { code: 'KW', name: 'Kuwait', dial: '965', min: 8, max: 8 },
  { code: 'OM', name: 'Oman', dial: '968', min: 8, max: 8 },
  { code: 'BH', name: 'Bahrain', dial: '973', min: 8, max: 8 },
  { code: 'IL', name: 'Israel', dial: '972', min: 9, max: 9 },
  { code: 'TR', name: 'Turkey', dial: '90', min: 10, max: 10 },
  { code: 'EG', name: 'Egypt', dial: '20', min: 10, max: 10 },
  { code: 'ZA', name: 'South Africa', dial: '27', min: 9, max: 9 },
  { code: 'NG', name: 'Nigeria', dial: '234', min: 10, max: 10 },
  { code: 'KE', name: 'Kenya', dial: '254', min: 9, max: 9 },
  { code: 'PK', name: 'Pakistan', dial: '92', min: 10, max: 10 },
  { code: 'BD', name: 'Bangladesh', dial: '880', min: 10, max: 10 },
  { code: 'LK', name: 'Sri Lanka', dial: '94', min: 9, max: 9 },
  { code: 'NP', name: 'Nepal', dial: '977', min: 10, max: 10 },
  { code: 'SG', name: 'Singapore', dial: '65', min: 8, max: 8 },
  { code: 'MY', name: 'Malaysia', dial: '60', min: 9, max: 10 },
  { code: 'ID', name: 'Indonesia', dial: '62', min: 9, max: 12 },
  { code: 'TH', name: 'Thailand', dial: '66', min: 9, max: 9 },
  { code: 'PH', name: 'Philippines', dial: '63', min: 10, max: 10 },
  { code: 'VN', name: 'Vietnam', dial: '84', min: 9, max: 9 },
  { code: 'HK', name: 'Hong Kong', dial: '852', min: 8, max: 8 },
  { code: 'CN', name: 'China', dial: '86', min: 11, max: 11 },
  { code: 'JP', name: 'Japan', dial: '81', min: 10, max: 10 },
  { code: 'KR', name: 'South Korea', dial: '82', min: 9, max: 10 },
  { code: 'AU', name: 'Australia', dial: '61', min: 9, max: 9 },
  { code: 'NZ', name: 'New Zealand', dial: '64', min: 8, max: 10 },
  { code: 'DE', name: 'Germany', dial: '49', min: 10, max: 11 },
  { code: 'FR', name: 'France', dial: '33', min: 9, max: 9 },
  { code: 'IT', name: 'Italy', dial: '39', min: 9, max: 10 },
  { code: 'ES', name: 'Spain', dial: '34', min: 9, max: 9 },
  { code: 'PT', name: 'Portugal', dial: '351', min: 9, max: 9 },
  { code: 'NL', name: 'Netherlands', dial: '31', min: 9, max: 9 },
  { code: 'IE', name: 'Ireland', dial: '353', min: 9, max: 9 },
  { code: 'CH', name: 'Switzerland', dial: '41', min: 9, max: 9 },
  { code: 'SE', name: 'Sweden', dial: '46', min: 9, max: 9 },
  { code: 'PL', name: 'Poland', dial: '48', min: 9, max: 9 },
  { code: 'RU', name: 'Russia', dial: '7', min: 10, max: 10 },
  { code: 'BR', name: 'Brazil', dial: '55', min: 10, max: 11 },
  { code: 'MX', name: 'Mexico', dial: '52', min: 10, max: 10 },
  { code: 'AR', name: 'Argentina', dial: '54', min: 10, max: 10 }
];

export const DEFAULT_COUNTRY = COUNTRIES[0]; // India

export const countryByCode = (code: string): Country => COUNTRIES.find((c) => c.code === code) ?? DEFAULT_COUNTRY;

/** "10 digits", "9 or 10 digits", "9 to 12 digits". */
export function digitsText(c: Country): string {
  if (c.min === c.max) return `${c.min} digits`;
  return c.max === c.min + 1 ? `${c.min} or ${c.max} digits` : `${c.min} to ${c.max} digits`;
}

/** Split a saved number ("+91 9876543210") into its country and the digits after the code. Without a "+" the digits are taken as Indian. */
export function parsePhone(value: string | null | undefined): { country: Country; national: string } {
  const raw = (value ?? '').trim();
  if (!raw) return { country: DEFAULT_COUNTRY, national: '' };
  const digits = raw.replace(/\D/g, '');
  if (!raw.startsWith('+')) return { country: DEFAULT_COUNTRY, national: digits };
  // The longest dialling code that matches; the first listed country wins a shared code (+1 is the US).
  const match = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => digits.startsWith(c.dial));
  return match ? { country: COUNTRIES.find((c) => c.dial === match.dial)!, national: digits.slice(match.dial.length) } : { country: DEFAULT_COUNTRY, national: digits };
}

/** "+91 9876543210", or "" when there are no digits. */
export const formatPhone = (country: Country, national: string): string => (national ? `+${country.dial} ${national}` : '');

/** Our own message for a number that is the wrong length for its country; null when it is fine (an empty number is fine). */
export function phoneError(country: Country, national: string): string | null {
  if (!national) return null;
  if (national.length < country.min || national.length > country.max) return `A ${country.name} number has ${digitsText(country)}.`;
  return null;
}
