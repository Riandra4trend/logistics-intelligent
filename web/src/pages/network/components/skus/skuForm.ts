// SKU editor form model + validation (LG-FR-80). Substitutes are SKU codes in preference order.
import type { SkuCreate } from '@/api/payloads';
import type { AbcClass, Sku, TempZone } from '@/api/types';
import type { TKey } from '@/i18n/core';

export interface SkuForm {
  code: string;
  name: string;
  category: string;
  temp_zone: TempZone;
  unit_weight_kg: string;
  unit_volume_m3: string;
  case_pack: string;
  price: string;
  unit_cost: string;
  is_active: boolean;
  substitutes: string[];
  shelf_life_days: string;
  allocation_controlled: boolean;
  abc_class: AbcClass | '';
}

export type FormErrors = Record<string, TKey>;

export function blankSkuForm(): SkuForm {
  return {
    code: '',
    name: '',
    category: '',
    temp_zone: 'dry',
    unit_weight_kg: '',
    unit_volume_m3: '',
    case_pack: '',
    price: '',
    unit_cost: '',
    is_active: true,
    substitutes: [],
    shelf_life_days: '',
    allocation_controlled: false,
    abc_class: '',
  };
}

export function skuToForm(s: Sku): SkuForm {
  return {
    code: s.code,
    name: s.name,
    category: s.category,
    temp_zone: s.temp_zone,
    unit_weight_kg: String(s.unit_weight_kg),
    unit_volume_m3: String(s.unit_volume_m3),
    case_pack: String(s.case_pack),
    price: String(s.price),
    unit_cost: String(s.unit_cost),
    is_active: s.is_active,
    substitutes: [...(s.substitutes ?? [])],
    shelf_life_days: s.shelf_life_days === null || s.shelf_life_days === undefined ? '' : String(s.shelf_life_days),
    allocation_controlled: !!s.allocation_controlled,
    abc_class: s.abc_class ?? '',
  };
}

function parse(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

/** Why a substitute code cannot be added (null = OK). */
export function substituteError(code: string, current: string[], selfCode: string, known: ReadonlySet<string>): TKey | null {
  const c = code.trim();
  if (!c) return 'common.required';
  if (c === selfCode.trim()) return 'net.skus.errSubSelf';
  if (current.includes(c)) return 'net.skus.errSubDuplicate';
  if (!known.has(c)) return 'net.skus.errSubUnknown';
  return null;
}

export function validateSkuForm(form: SkuForm, known: ReadonlySet<string>): { errors: FormErrors; body: SkuCreate | null } {
  const errors: FormErrors = {};
  const code = form.code.trim();
  const name = form.name.trim();
  const category = form.category.trim();
  if (!code) errors.code = 'common.required';
  if (!name) errors.name = 'common.required';
  if (!category) errors.category = 'common.required';

  const positive = (key: keyof SkuForm & string, integer = false): number | null => {
    const n = parse(String(form[key]));
    if (n === null) errors[key] = 'common.required';
    else if (Number.isNaN(n)) errors[key] = 'net.form.errNumber';
    else if (integer && !Number.isInteger(n)) errors[key] = 'net.form.errInteger';
    else if (n <= 0) errors[key] = 'net.form.errPositive';
    else return n;
    return null;
  };
  const nonNegativeInt = (key: keyof SkuForm & string): number | null => {
    const n = parse(String(form[key]));
    if (n === null) errors[key] = 'common.required';
    else if (Number.isNaN(n)) errors[key] = 'net.form.errNumber';
    else if (!Number.isInteger(n)) errors[key] = 'net.form.errInteger';
    else if (n < 0) errors[key] = 'net.form.errNonNegative';
    else return n;
    return null;
  };
  const weight = positive('unit_weight_kg');
  const volume = positive('unit_volume_m3');
  const casePack = positive('case_pack', true);
  const price = nonNegativeInt('price');
  const unitCost = nonNegativeInt('unit_cost');
  let shelfLife: number | null = null;
  if (form.shelf_life_days.trim() !== '') {
    const n = parse(form.shelf_life_days);
    if (n === null || Number.isNaN(n)) errors.shelf_life_days = 'net.form.errNumber';
    else if (!Number.isInteger(n)) errors.shelf_life_days = 'net.form.errInteger';
    else if (n < 1 || n > 3650) errors.shelf_life_days = 'net.skus.errShelfLife';
    else shelfLife = n;
  }

  form.substitutes.forEach((s, i) => {
    if (s === code) errors[`substitutes.${i}`] = 'net.skus.errSubSelf';
    else if (!known.has(s)) errors[`substitutes.${i}`] = 'net.skus.errSubUnknown';
    else if (form.substitutes.indexOf(s) !== i) errors[`substitutes.${i}`] = 'net.skus.errSubDuplicate';
  });

  if (Object.keys(errors).length > 0 || weight === null || volume === null || casePack === null || price === null || unitCost === null) {
    return { errors, body: null };
  }
  return {
    errors,
    body: {
      code,
      name,
      category,
      temp_zone: form.temp_zone,
      unit_weight_kg: weight,
      unit_volume_m3: volume,
      case_pack: casePack,
      price,
      unit_cost: unitCost,
      is_active: form.is_active,
      substitutes: [...form.substitutes],
      shelf_life_days: shelfLife,
      allocation_controlled: form.allocation_controlled,
      abc_class: form.abc_class || null,
    },
  };
}
