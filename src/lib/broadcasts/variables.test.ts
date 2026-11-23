import { describe, it, expect } from 'vitest';
import type { Contact } from '@/types';
import {
  resolveVariable,
  resolveVariables,
  buildPreviewText,
  DEFAULT_FIRST_NAME_FALLBACK,
  SAMPLE_CONTACT,
  type VariableMapping,
} from './variables';

function contact(overrides: Partial<Contact> = {}): Contact {
  return {
    id: 'c-1',
    user_id: 'user-1',
    phone: '+919876543210',
    opt_in_status: 'yes',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('resolveVariable', () => {
  it('returns "" for an undefined mapping', () => {
    expect(resolveVariable(undefined, contact())).toBe('');
  });

  it('resolves a static mapping to its literal value', () => {
    const mapping: VariableMapping = { type: 'static', value: '20% OFF' };
    expect(resolveVariable(mapping, contact())).toBe('20% OFF');
  });

  it('resolves a field mapping to the matching contact field', () => {
    const c = contact({ name: 'Priya Shankar', company: 'Rani Boutique' });
    expect(resolveVariable({ type: 'field', value: 'name' }, c)).toBe('Priya Shankar');
    expect(resolveVariable({ type: 'field', value: 'company' }, c)).toBe('Rani Boutique');
    expect(resolveVariable({ type: 'field', value: 'phone' }, c)).toBe(c.phone);
  });

  it('resolves a custom_field mapping from the provided index', () => {
    const customValues = new Map([['field-123', 'Gold Member']]);
    expect(resolveVariable({ type: 'custom_field', value: 'field-123' }, contact(), customValues)).toBe(
      'Gold Member',
    );
  });

  it('custom_field with no matching entry resolves to ""', () => {
    expect(resolveVariable({ type: 'custom_field', value: 'missing' }, contact(), new Map())).toBe('');
  });

  describe('field: "first_name" (T7)', () => {
    it("takes only the contact's first whitespace-separated token", () => {
      expect(resolveVariable({ type: 'field', value: 'first_name' }, contact({ name: 'Priya Shankar' }))).toBe(
        'Priya',
      );
    });

    it('falls back to the bilingual default when the contact has no name', () => {
      expect(resolveVariable({ type: 'field', value: 'first_name' }, contact({ name: undefined }))).toBe(
        DEFAULT_FIRST_NAME_FALLBACK,
      );
    });

    it('falls back when the name is only whitespace', () => {
      expect(resolveVariable({ type: 'field', value: 'first_name' }, contact({ name: '   ' }))).toBe(
        DEFAULT_FIRST_NAME_FALLBACK,
      );
    });
  });
});

describe('resolveVariables', () => {
  it('resolves every key in numeric order, 10 after 2 (not lexicographic)', () => {
    const variables: Record<string, VariableMapping> = {
      '2': { type: 'static', value: 'second' },
      '10': { type: 'static', value: 'tenth' },
      '1': { type: 'static', value: 'first' },
    };
    expect(resolveVariables(variables, contact())).toEqual(['first', 'second', 'tenth']);
  });
});

describe('buildPreviewText', () => {
  const template = { body_text: 'Hi {{1}}, {{2}} has {{3}} for you!' };

  it('fills every mapped placeholder', () => {
    const variables: Record<string, VariableMapping> = {
      '1': { type: 'field', value: 'first_name' },
      '2': { type: 'static', value: 'Rani Boutique' },
      '3': { type: 'static', value: 'a special offer' },
    };
    const text = buildPreviewText(template, variables, contact({ name: 'Priya Shankar' }));
    expect(text).toBe('Hi Priya, Rani Boutique has a special offer for you!');
  });

  it('shows the literal placeholder for an unmapped key', () => {
    const text = buildPreviewText(template, {}, SAMPLE_CONTACT);
    expect(text).toBe('Hi {{1}}, {{2}} has {{3}} for you!');
  });

  it('shows the literal placeholder for a mapped-but-empty static value', () => {
    const variables: Record<string, VariableMapping> = {
      '1': { type: 'static', value: '' },
      '2': { type: 'static', value: 'Rani Boutique' },
      '3': { type: 'static', value: 'a special offer' },
    };
    const text = buildPreviewText(template, variables, SAMPLE_CONTACT);
    expect(text).toBe('Hi {{1}}, Rani Boutique has a special offer for you!');
  });

  it('is a no-op for a template with no placeholders', () => {
    expect(buildPreviewText({ body_text: 'No variables here.' }, {}, SAMPLE_CONTACT)).toBe(
      'No variables here.',
    );
  });
});
