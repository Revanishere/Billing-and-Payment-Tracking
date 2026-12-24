import { describe, expect, it } from 'vitest';
import {
  applyTemplateFormulas,
  evaluateFormula,
  getDefaultTemplateConfig,
  numberToIndianWords,
  resolveTemplateConfig,
} from './invoiceMath';

describe('Phase 2 Dynamic Template Formulas & Words', () => {
  it('evaluates school timetable class and period formulas safely', () => {
    const vars = {
      starting_class: 1,
      ending_class: 10,
      periods_per_class: 8,
      extra_periods: 6,
    };

    const tpl = getDefaultTemplateConfig('school_timetable');
    const computed = applyTemplateFormulas(tpl.fields, vars);

    expect(computed.total_classes).toBe(10);
    expect(computed.total_periods).toBe(86);
  });

  it('preserves manual edits on total_classes (e.g. 12) and recalculates downstream total_periods', () => {
    const tpl = getDefaultTemplateConfig('school_timetable');
    const afterManualClasses = applyTemplateFormulas(
      tpl.fields,
      {
        starting_class: 1,
        ending_class: 10,
        total_classes: 12,
        periods_per_class: 8,
        extra_periods: 0,
      },
      { editedKey: 'total_classes', manualOverrides: { total_classes: true } }
    );

    expect(afterManualClasses.total_classes).toBe(12);
    expect(afterManualClasses.total_periods).toBe(96);

    // Changing periods_per_class later still respects manual total_classes = 12
    const afterPeriodChange = applyTemplateFormulas(
      tpl.fields,
      { ...afterManualClasses, periods_per_class: 9 },
      { editedKey: 'periods_per_class', manualOverrides: { total_classes: true } }
    );
    expect(afterPeriodChange.total_classes).toBe(12);
    expect(afterPeriodChange.total_periods).toBe(108);
  });

  it('handles zero division and invalid expressions safely without eval', () => {
    expect(evaluateFormula('10 / 0', {})).toBe(0);
    expect(evaluateFormula('a + (b * 2)', { a: 5, b: 3 })).toBe(11);
    expect(evaluateFormula('alert(1)', {})).toBe(0);
  });

  it('formats Indian Rupee amounts into words accurately', () => {
    expect(numberToIndianWords(10000)).toBe('Ten Thousand Rupees Only');
    expect(numberToIndianWords(125450)).toBe('One Lakh Twenty Five Thousand Four Hundred Fifty Rupees Only');
    expect(numberToIndianWords(0)).toBe('Zero Rupees Only');
  });

  it('uses School Teacher wording and default rate 6 for school_timetable templates', () => {
    const def = getDefaultTemplateConfig('school_timetable');
    expect(def.default_items[0].description).toBe('School Teacher & Class-wise Timetable Design');
    expect(def.default_items[0].rate).toBe(6);

    const legacyResolved = resolveTemplateConfig({
      id: 't1',
      tenant_id: 'ten1',
      slug: 'school-timetable',
      name: 'School Timetable Invoice',
      category: 'school_timetable',
      description: '',
      visible_fields: [],
      layout_style: 'classic_memo',
      color_palette: { primary: '#1e3a8a', accent: '#0f766e' },
      config: {
        default_items: [
          {
            description: 'School Master Timetable & Class-wise Timetable Design',
            rate: 25,
            quantity: 1,
            is_taxable: false,
          },
        ],
      },
      is_default: true,
      is_active: true,
      created_at: '',
      updated_at: '',
    });
    expect(legacyResolved.default_items[0].description).toBe('School Teacher & Class-wise Timetable Design');
    expect(legacyResolved.default_items[0].rate).toBe(6);
  });
});
