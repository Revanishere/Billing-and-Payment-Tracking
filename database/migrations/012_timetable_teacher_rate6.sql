-- 012_timetable_teacher_rate6.sql
-- Update existing school-timetable templates from legacy "School Master..." / rate 25 to "School Teacher..." / rate 6

UPDATE public.invoice_templates
SET config = jsonb_set(
  config,
  '{default_items}',
  '[{"description":"School Teacher & Class-wise Timetable Design","rate":6,"quantity":1,"is_taxable":false,"remarks":"Per Period / Class"}]'::jsonb,
  true
)
WHERE category = 'school_timetable'
  AND (
    config->'default_items'->0->>'description' IN (
      'School Master Timetable & Class-wise Timetable Design',
      'School Master & Class-wise Timetable Design'
    )
    OR (config->'default_items'->0->>'rate')::numeric = 25
  );
