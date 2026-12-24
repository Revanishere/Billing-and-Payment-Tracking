import type { InvoiceTemplate, TemplateCategory, TemplateConfig, TemplateFieldDef } from '../types/database';

/**
 * Safe recursive-descent arithmetic parser for custom field formulas.
 * Supports +, -, *, /, parentheses, numeric literals, and variable names.
 */
export function evaluateFormula(
  formula: string | undefined | null,
  variables: Record<string, string | number | undefined>
): number | null {
  if (!formula || !formula.trim()) return null;

  const tokens: string[] = [];
  const src = formula.trim();
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ('+-*/()'.includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = '';
      while (i < src.length && /[0-9.]/.test(src[i])) {
        num += src[i++];
      }
      tokens.push(num);
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let id = '';
      while (i < src.length && /[a-zA-Z0-9_]/.test(src[i])) {
        id += src[i++];
      }
      tokens.push(id);
      continue;
    }
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpr(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parseFactor();
      if (op === '/') {
        val = right === 0 ? 0 : val / right;
      } else {
        val = val * right;
      }
    }
    return val;
  }

  function parseFactor(): number {
    const tok = peek();
    if (!tok) return 0;
    if (tok === '(') {
      consume();
      const inside = parseExpr();
      if (peek() === ')') consume();
      return inside;
    }
    if (tok === '-') {
      consume();
      return -parseFactor();
    }
    consume();
    if (/^[0-9.]+$/.test(tok)) {
      const n = Number(tok);
      return Number.isFinite(n) ? n : 0;
    }
    const rawVar = variables[tok];
    const numVar = Number(rawVar ?? 0);
    return Number.isFinite(numVar) ? numVar : 0;
  }

  const result = parseExpr();
  if (!Number.isFinite(result)) return null;
  return Math.round((result + Number.EPSILON) * 100) / 100;
}

/**
 * Recompute formula-backed fields in declaration order while preserving
 * manual edits (`editedKey` and any previously marked `manualOverrides`).
 */
export function applyTemplateFormulas(
  fields: TemplateFieldDef[],
  values: Record<string, string | number>,
  options?: {
    editedKey?: string;
    manualOverrides?: Record<string, boolean>;
  }
): Record<string, string | number> {
  const next = { ...values };
  const editedKey = options?.editedKey;
  const overrides = options?.manualOverrides ?? {};

  for (const field of fields) {
    if (!field.formula || !field.formula.trim()) continue;
    // Never overwrite the field currently being typed into or explicitly overridden
    if (field.key === editedKey || overrides[field.key]) continue;

    // Avoid forcing "1" for total_classes before starting_class & ending_class are both entered
    if (
      field.key === 'total_classes' &&
      (next.starting_class === undefined ||
        next.starting_class === '' ||
        next.ending_class === undefined ||
        next.ending_class === '')
    ) {
      continue;
    }

    // Avoid forcing 0 for total_periods if neither total_classes nor periods_per_class is entered
    if (
      field.key === 'total_periods' &&
      (next.total_classes === undefined || next.total_classes === '') &&
      (next.periods_per_class === undefined || next.periods_per_class === '')
    ) {
      continue;
    }

    const computed = evaluateFormula(field.formula, next);
    if (computed !== null) {
      next[field.key] = Math.max(0, computed);
    }
  }
  return next;
}

export function getDefaultTemplateConfig(category: TemplateCategory | string): TemplateConfig {
  if (category === 'school_timetable') {
    return {
      title_en: 'CASH MEMO / BILL',
      title_mr: 'कॅश मेमो / बिल',
      subtitle: 'School Timetable Preparation & Academic Scheduling',
      show_udise: true,
      show_qr: true,
      show_bank_details: true,
      columns: {
        description_label: 'Service / Work Description (कामाचा तपशील)',
        rate_label: 'Rate (₹)',
        quantity_label: 'Qty / Periods',
        amount_label: 'Amount (₹)',
        show_taxable: true,
        show_remarks: true,
      },
      fields: [
        { key: 'year_of_timetable', label: 'Year of Timetable', label_mr: 'वेळापत्रक वर्ष', type: 'text', placeholder: '2026-27' },
        { key: 'starting_class', label: 'Starting Class', label_mr: 'सुरुवातीचा वर्ग', type: 'number', placeholder: '1' },
        { key: 'ending_class', label: 'Ending Class', label_mr: 'शेवटचा वर्ग', type: 'number', placeholder: '10' },
        { key: 'total_classes', label: 'Total Number of Classes', label_mr: 'एकूण वर्ग', type: 'number', formula: 'ending_class - starting_class + 1' },
        { key: 'periods_per_class', label: 'Periods Per Class', label_mr: 'तासिका प्रति वर्ग', type: 'number', placeholder: '8' },
        { key: 'extra_periods', label: 'Extra Periods', label_mr: 'अतिरिक्त तासिका', type: 'number', placeholder: '0' },
        { key: 'total_periods', label: 'Total Periods of School', label_mr: 'शाळेच्या एकूण तासिका', type: 'number', formula: 'total_classes * periods_per_class + extra_periods' },
      ],
      default_qty_formula: 'total_periods',
      default_items: [
        { description: 'School Teacher & Class-wise Timetable Design', rate: 6, quantity: 1, is_taxable: false, remarks: '' },
      ],
    };
  }

  if (category === 'school_examination') {
    return {
      title_en: 'EXAMINATION SERVICE BILL',
      title_mr: 'परीक्षा सेवा बिल / कॅश मेमो',
      subtitle: 'NMMS, Scholarship & School Examination Services',
      show_udise: true,
      show_qr: true,
      show_bank_details: true,
      columns: {
        description_label: 'Examination Service Description',
        rate_label: 'Fee / Rate (₹)',
        quantity_label: 'Students / Qty',
        amount_label: 'Amount (₹)',
        show_taxable: true,
        show_remarks: true,
      },
      fields: [
        { key: 'examination_name', label: 'Examination Name', label_mr: 'परीक्षेचे नाव', type: 'text', placeholder: 'NMMS Examination 2026' },
        { key: 'examination_year', label: 'Examination Year', label_mr: 'परीक्षा वर्ष', type: 'text', placeholder: '2026' },
        {
          key: 'examination_category',
          label: 'Examination Category',
          label_mr: 'परीक्षा प्रकार',
          type: 'select',
          options: ['NMMS', 'Scholarship', 'Navodaya', 'Annual Exam', 'Other'],
        },
      ],
      default_qty_formula: '',
      default_items: [
        { description: 'NMMS Examination 2026 — Registration & Processing', rate: 150, quantity: 1, is_taxable: false, remarks: '' },
      ],
    };
  }

  if (category === 'school_affiliation') {
    return {
      title_en: 'AFFILIATION FEE INVOICE',
      title_mr: 'संलग्नता शुल्क बिल',
      subtitle: 'School Affiliation, Renewal & Board Documentation',
      show_udise: true,
      show_qr: true,
      show_bank_details: true,
      columns: {
        description_label: 'Affiliation / Documentation Item',
        rate_label: 'Fee (₹)',
        quantity_label: 'Qty',
        amount_label: 'Amount (₹)',
        show_taxable: true,
        show_remarks: true,
      },
      fields: [
        { key: 'school_name', label: 'School Name (on Certificate)', label_mr: 'शाळेचे नाव', type: 'text' },
        {
          key: 'affiliation_type',
          label: 'Affiliation Type',
          label_mr: 'संलग्नता प्रकार',
          type: 'select',
          options: ['New Affiliation', 'Renewal', 'Extension', 'Board NOC', 'Other'],
        },
        { key: 'academic_year', label: 'Academic Year', label_mr: 'शैक्षणिक वर्ष', type: 'text', placeholder: '2026-27' },
      ],
      default_qty_formula: '',
      default_items: [
        { description: 'School Affiliation Fee & Documentation', rate: 5000, quantity: 1, is_taxable: false, remarks: '' },
      ],
    };
  }

  return {
    title_en: 'CASH MEMO',
    title_mr: 'सेवा बिल / कॅश मेमो',
    subtitle: 'General School & Multiservice Billing',
    show_udise: true,
    show_qr: true,
    show_bank_details: true,
    columns: {
      description_label: 'Service Description (सेवेचा तपशील)',
      rate_label: 'Price / Rate (₹)',
      quantity_label: 'Quantity',
      amount_label: 'Amount (₹)',
      show_taxable: true,
      show_remarks: true,
    },
    fields: [{ key: 'service_year', label: 'Service Year', label_mr: 'सेवा वर्ष', type: 'text', placeholder: '2026-27' }],
    default_qty_formula: '',
    default_items: [
      { description: 'School Multiservice Support', rate: 1000, quantity: 1, is_taxable: false, remarks: '' },
    ],
  };
}

export function resolveTemplateConfig(template: InvoiceTemplate | null | undefined): TemplateConfig {
  const base = getDefaultTemplateConfig(template?.category ?? 'general_service');
  const raw = template?.config;
  if (!raw) return base;
  const rawItems =
    Array.isArray(raw.default_items) && raw.default_items.length > 0 ? raw.default_items : base.default_items;

  const normalizedItems = rawItems.map((item) => {
    const desc = String(item.description || '').trim();
    const isLegacyMasterDefault =
      template?.category === 'school_timetable' &&
      /^School Master(?: Timetable)? & Class-wise Timetable Design$/i.test(desc);
    if (!isLegacyMasterDefault) return item;
    return {
      ...item,
      description: 'School Teacher & Class-wise Timetable Design',
      rate: Number(item.rate) === 25 ? 6 : item.rate,
    };
  });

  return {
    ...base,
    ...raw,
    columns: {
      ...base.columns,
      ...(raw.columns ?? {}),
    },
    fields: Array.isArray(raw.fields) && raw.fields.length > 0 ? raw.fields : base.fields,
    default_items: normalizedItems,
  };
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`;
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  return `${h ? ONES[h] + ' Hundred' : ''}${h && rem ? ' ' : ''}${rem ? twoDigits(rem) : ''}`;
}

/**
 * Convert INR numeric amount into Indian-system words (Lakhs / Crores).
 */
export function numberToIndianWords(amount: number): string {
  const safe = Math.max(0, Number(amount) || 0);
  const rupees = Math.floor(safe);
  const paise = Math.round((safe - rupees) * 100);

  if (rupees === 0 && paise === 0) return 'Zero Rupees Only';

  const parts: string[] = [];
  let rem = rupees;

  const crore = Math.floor(rem / 10000000);
  rem %= 10000000;
  const lakh = Math.floor(rem / 100000);
  rem %= 100000;
  const thousand = Math.floor(rem / 1000);
  rem %= 1000;

  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rem) parts.push(threeDigits(rem));

  let result = `${parts.join(' ')} Rupees`;
  if (paise > 0) {
    result += ` and ${twoDigits(paise)} Paise`;
  }
  return `${result} Only`;
}
