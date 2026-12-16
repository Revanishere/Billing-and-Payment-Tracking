-- 009_fix_terms_newline.sql
-- Replace literal '\n' stored in existing tenant terms_and_conditions with actual newline characters

UPDATE public.tenants
SET terms_and_conditions = replace(terms_and_conditions, '\n', E'\n')
WHERE terms_and_conditions LIKE '%\n%';

UPDATE public.invoices
SET terms_and_conditions = replace(terms_and_conditions, '\n', E'\n')
WHERE status = 'draft' AND terms_and_conditions LIKE '%\n%';
