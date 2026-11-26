import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatPhone, parsePhone, phoneError, countryByCode } from '../../utils/countries';
import { PhoneInput } from './PhoneInput';

afterEach(cleanup);

const Harness = ({ start = '' }: { start?: string }) => {
  const [v, setV] = useState(start);
  return (
    <>
      <PhoneInput value={v} onChange={setV} />
      <output data-testid="value">{v}</output>
    </>
  );
};
const number = () => screen.getByLabelText('Phone') as HTMLInputElement;
const value = () => screen.getByTestId('value').textContent;

describe('phone numbers', () => {
  it('splits a saved number into its country and digits', () => {
    expect(parsePhone('+91 9876543210')).toMatchObject({ national: '9876543210', country: { code: 'IN' } });
    expect(parsePhone('+971 501234567').country.code).toBe('AE');
    expect(parsePhone('98765 43210')).toMatchObject({ national: '9876543210', country: { code: 'IN' } }); // no code: India
    expect(parsePhone('')).toMatchObject({ national: '', country: { code: 'IN' } });
    expect(formatPhone(countryByCode('IN'), '9876543210')).toBe('+91 9876543210');
    expect(formatPhone(countryByCode('IN'), '')).toBe('');
  });

  it('checks the length for the country, and allows an empty number', () => {
    expect(phoneError(countryByCode('IN'), '12345')).toBe('A India number has 10 digits.');
    expect(phoneError(countryByCode('IN'), '9876543210')).toBeNull();
    expect(phoneError(countryByCode('SG'), '81234567')).toBeNull();
    expect(phoneError(countryByCode('IN'), '')).toBeNull();
  });
});

describe('PhoneInput', () => {
  it('starts on India (+91) and takes digits only, up to the length', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: /India \+91/ })).toBeTruthy();
    fireEvent.change(number(), { target: { value: '98a76-5 43210999' } });
    expect(value()).toBe('+91 9876543210');
  });

  it('shows our own message for a short number once the field is left', () => {
    render(<Harness />);
    fireEvent.change(number(), { target: { value: '12345' } });
    expect(screen.queryByRole('alert')).toBeNull(); // not while typing
    fireEvent.blur(number());
    expect(screen.getByRole('alert').textContent).toBe('A India number has 10 digits.');
  });

  it('searches the countries and switches the code', () => {
    render(<Harness start="+91 9876543210" />);
    fireEvent.click(screen.getByRole('button', { name: /Country code/ }));
    fireEvent.change(screen.getByLabelText('Search country or code'), { target: { value: 'sing' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.click(within(screen.getByRole('option', { name: /Singapore/ })).getByRole('button'));
    expect(value()).toBe('+65 98765432'); // cut to Singapore's 8 digits
    expect(screen.getByRole('button', { name: /Singapore \+65/ })).toBeTruthy();
  });

  it('finds a country by its code', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Country code/ }));
    fireEvent.change(screen.getByLabelText('Search country or code'), { target: { value: '+44' } });
    expect(screen.getByRole('option', { name: /United Kingdom/ })).toBeTruthy();
  });
});
