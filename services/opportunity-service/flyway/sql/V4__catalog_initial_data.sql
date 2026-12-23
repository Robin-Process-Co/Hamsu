-- Initial, editable catalog data (D-146). Every row can be changed or deactivated from the Admin Panel.
-- The three example templates carry no required attribute, no minimum and no maximum: they show the
-- engine and state no technical threshold, quality standard or regulatory requirement.

INSERT INTO catalog_unit (unit_code, kind, label_fa, label_en) VALUES
  ('kg', 'quantity', 'کیلوگرم', 'Kilogram'),
  ('t', 'quantity', 'تن', 'Tonne'),
  ('L', 'quantity', 'لیتر', 'Litre'),
  ('bbl', 'quantity', 'بشکه', 'Barrel'),
  ('drum', 'quantity', 'بشکهٔ بسته‌بندی', 'Drum'),
  ('IRR/kg', 'price', 'ریال به ازای هر کیلوگرم', 'IRR per kilogram'),
  ('IRR/t', 'price', 'ریال به ازای هر تن', 'IRR per tonne'),
  ('IRR/L', 'price', 'ریال به ازای هر لیتر', 'IRR per litre'),
  ('USD/t', 'price', 'دلار به ازای هر تن', 'USD per tonne'),
  ('USD/bbl', 'price', 'دلار به ازای هر بشکه', 'USD per barrel');

INSERT INTO catalog_packaging (packaging_code, label_fa, label_en) VALUES
  ('bulk', 'فله', 'Bulk'),
  ('drum', 'بشکه', 'Drum'),
  ('ibc', 'مخزن IBC', 'IBC tote'),
  ('flexitank', 'فلکسی‌تانک', 'Flexitank'),
  ('jumbo_bag', 'جامبوبگ', 'Jumbo bag'),
  ('carton', 'کارتن', 'Carton'),
  ('tank_truck', 'تانکر جاده‌ای', 'Tank truck');

INSERT INTO catalog_delivery_basis (basis_code, scope, label_fa, label_en) VALUES
  ('ex_works_domestic', 'domestic', 'تحویل درب کارخانه یا انبار فروشنده', 'Ex seller''s plant or warehouse'),
  ('delivered_domestic', 'domestic', 'تحویل در محل خریدار', 'Delivered to the buyer''s site'),
  ('terminal_domestic', 'domestic', 'تحویل در پایانه یا مخزن', 'Delivered at a terminal or depot'),
  ('exw', 'international', 'EXW — تحویل در محل کار', 'EXW — Ex Works'),
  ('fca', 'international', 'FCA — تحویل به حمل‌کننده', 'FCA — Free Carrier'),
  ('fob', 'international', 'FOB — تحویل روی عرشه', 'FOB — Free On Board'),
  ('cfr', 'international', 'CFR — هزینه و کرایه', 'CFR — Cost and Freight'),
  ('cif', 'international', 'CIF — هزینه، بیمه و کرایه', 'CIF — Cost, Insurance and Freight'),
  ('cpt', 'international', 'CPT — کرایه پرداخت‌شده تا', 'CPT — Carriage Paid To'),
  ('dap', 'international', 'DAP — تحویل در محل', 'DAP — Delivered At Place');

INSERT INTO catalog_category (category_id, code, label_fa, label_en, display_order) VALUES
  (gen_random_uuid(), 'base_oils', 'روغن پایه', 'Base oils', 10),
  (gen_random_uuid(), 'lubricants', 'روانکار', 'Lubricants', 20),
  (gen_random_uuid(), 'bitumen', 'قیر', 'Bitumen', 30),
  (gen_random_uuid(), 'fuel_oil', 'نفت کوره', 'Fuel oil', 40),
  (gen_random_uuid(), 'diesel', 'گازوئیل', 'Diesel', 50),
  (gen_random_uuid(), 'petroleum_solvents', 'حلال‌های نفتی', 'Petroleum solvents', 60),
  (gen_random_uuid(), 'paraffin_wax', 'پارافین و واکس', 'Paraffin and wax', 70),
  (gen_random_uuid(), 'petrochemicals', 'محصولات پتروشیمی', 'Petrochemical products', 80),
  (gen_random_uuid(), 'additives', 'افزودنی‌ها', 'Additives', 90),
  (gen_random_uuid(), 'other_petroleum', 'سایر فرآورده‌های نفتی', 'Other petroleum products', 100);

-- Example template: base_oils
INSERT INTO catalog_template_version (template_version_id, category_id, version_no, status, quantity_units, price_units, packaging_codes, created_by)
  SELECT gen_random_uuid(), category_id, 1, 'draft', ARRAY['kg','t','L','bbl'], ARRAY['IRR/kg','IRR/t','IRR/L','USD/t','USD/bbl'], ARRAY['bulk','drum','ibc','flexitank','tank_truck'], 'system:initial-catalog'
    FROM catalog_category WHERE code = 'base_oils';
INSERT INTO catalog_attribute (attribute_id, template_version_id, attribute_key, data_type, label_fa, label_en, unit_label, options, display_order)
  SELECT gen_random_uuid(), v.template_version_id, a.k, a.t, a.fa, a.en, a.u::text, a.o::jsonb, a.n
    FROM (VALUES
    ('api_group', 'single_select', 'گروه API', 'API group', NULL, '[{"value": "group_1", "labelFa": "گروه I", "labelEn": "Group I"}, {"value": "group_2", "labelFa": "گروه II", "labelEn": "Group II"}, {"value": "group_3", "labelFa": "گروه III", "labelEn": "Group III"}, {"value": "group_4", "labelFa": "گروه IV", "labelEn": "Group IV"}, {"value": "group_5", "labelFa": "گروه V", "labelEn": "Group V"}]'::jsonb, 10),
    ('viscosity_grade', 'short_text', 'گرید گرانروی', 'Viscosity grade', NULL, NULL, 20),
    ('origin_type', 'single_select', 'نوع تولید', 'Production type', NULL, '[{"value": "virgin", "labelFa": "تصفیهٔ اول", "labelEn": "Virgin"}, {"value": "re_refined", "labelFa": "تصفیهٔ دوم", "labelEn": "Re-refined"}]'::jsonb, 30),
    ('kv40', 'decimal', 'گرانروی سینماتیک در ۴۰°C', 'Kinematic viscosity at 40 °C', 'cSt', NULL, 40),
    ('kv100', 'decimal', 'گرانروی سینماتیک در ۱۰۰°C', 'Kinematic viscosity at 100 °C', 'cSt', NULL, 50),
    ('viscosity_index', 'integer', 'شاخص گرانروی', 'Viscosity index', NULL, NULL, 60),
    ('flash_point', 'decimal', 'نقطهٔ اشتعال', 'Flash point', '°C', NULL, 70),
    ('pour_point', 'decimal', 'نقطهٔ ریزش', 'Pour point', '°C', NULL, 80),
    ('sulfur', 'decimal', 'گوگرد', 'Sulfur content', '% wt', NULL, 90),
    ('density15', 'decimal', 'چگالی در ۱۵°C', 'Density at 15 °C', 'kg/m³', NULL, 100),
    ('colour', 'decimal', 'رنگ (ASTM)', 'Colour (ASTM)', NULL, NULL, 110)
    ) AS a (k, t, fa, en, u, o, n),
         catalog_template_version v JOIN catalog_category c USING (category_id)
   WHERE c.code = 'base_oils' AND v.version_no = 1;
INSERT INTO catalog_document_requirement (requirement_id, template_version_id, requirement_key, label_fa, label_en, party, display_order)
  SELECT gen_random_uuid(), v.template_version_id, d.k, d.fa, d.en, d.p, d.n
    FROM (VALUES
    ('analysis_certificate', 'گواهی آنالیز', 'Certificate of analysis', 'organizer', 10),
    ('technical_data_sheet', 'برگهٔ اطلاعات فنی', 'Technical data sheet', 'organizer', 20)
    ) AS d (k, fa, en, p, n),
         catalog_template_version v JOIN catalog_category c USING (category_id)
   WHERE c.code = 'base_oils' AND v.version_no = 1;

-- Example template: bitumen
INSERT INTO catalog_template_version (template_version_id, category_id, version_no, status, quantity_units, price_units, packaging_codes, created_by)
  SELECT gen_random_uuid(), category_id, 1, 'draft', ARRAY['kg','t'], ARRAY['IRR/kg','IRR/t','USD/t'], ARRAY['bulk','drum','jumbo_bag','tank_truck'], 'system:initial-catalog'
    FROM catalog_category WHERE code = 'bitumen';
INSERT INTO catalog_attribute (attribute_id, template_version_id, attribute_key, data_type, label_fa, label_en, unit_label, options, display_order)
  SELECT gen_random_uuid(), v.template_version_id, a.k, a.t, a.fa, a.en, a.u::text, a.o::jsonb, a.n
    FROM (VALUES
    ('grading_system', 'single_select', 'سیستم درجه‌بندی', 'Grading system', NULL, '[{"value": "penetration", "labelFa": "نفوذی", "labelEn": "Penetration"}, {"value": "viscosity", "labelFa": "گرانروی (VG)", "labelEn": "Viscosity (VG)"}, {"value": "performance", "labelFa": "عملکردی (PG)", "labelEn": "Performance (PG)"}, {"value": "emulsion", "labelFa": "امولسیون", "labelEn": "Emulsion"}, {"value": "cutback", "labelFa": "محلول", "labelEn": "Cutback"}]'::jsonb, 10),
    ('grade', 'short_text', 'گرید', 'Grade', NULL, NULL, 20),
    ('penetration', 'numeric_range', 'درجهٔ نفوذ در ۲۵°C', 'Penetration at 25 °C', '0.1 mm', NULL, 30),
    ('softening_point', 'decimal', 'نقطهٔ نرمی', 'Softening point', '°C', NULL, 40),
    ('ductility', 'decimal', 'شکل‌پذیری در ۲۵°C', 'Ductility at 25 °C', 'cm', NULL, 50),
    ('flash_point', 'decimal', 'نقطهٔ اشتعال', 'Flash point', '°C', NULL, 60),
    ('solubility', 'decimal', 'حلالیت', 'Solubility', '% wt', NULL, 70),
    ('production_date', 'date', 'تاریخ تولید', 'Production date', NULL, NULL, 80)
    ) AS a (k, t, fa, en, u, o, n),
         catalog_template_version v JOIN catalog_category c USING (category_id)
   WHERE c.code = 'bitumen' AND v.version_no = 1;
INSERT INTO catalog_document_requirement (requirement_id, template_version_id, requirement_key, label_fa, label_en, party, display_order)
  SELECT gen_random_uuid(), v.template_version_id, d.k, d.fa, d.en, d.p, d.n
    FROM (VALUES
    ('analysis_certificate', 'گواهی آنالیز', 'Certificate of analysis', 'organizer', 10)
    ) AS d (k, fa, en, p, n),
         catalog_template_version v JOIN catalog_category c USING (category_id)
   WHERE c.code = 'bitumen' AND v.version_no = 1;

-- Example template: diesel
INSERT INTO catalog_template_version (template_version_id, category_id, version_no, status, quantity_units, price_units, packaging_codes, created_by)
  SELECT gen_random_uuid(), category_id, 1, 'draft', ARRAY['L','t','bbl'], ARRAY['IRR/L','IRR/t','USD/t','USD/bbl'], ARRAY['bulk','tank_truck','flexitank'], 'system:initial-catalog'
    FROM catalog_category WHERE code = 'diesel';
INSERT INTO catalog_attribute (attribute_id, template_version_id, attribute_key, data_type, label_fa, label_en, unit_label, options, display_order)
  SELECT gen_random_uuid(), v.template_version_id, a.k, a.t, a.fa, a.en, a.u::text, a.o::jsonb, a.n
    FROM (VALUES
    ('sulfur', 'decimal', 'گوگرد', 'Sulfur content', 'mg/kg', NULL, 10),
    ('cetane', 'decimal', 'عدد ستان', 'Cetane number', NULL, NULL, 20),
    ('density15', 'decimal', 'چگالی در ۱۵°C', 'Density at 15 °C', 'kg/m³', NULL, 30),
    ('flash_point', 'decimal', 'نقطهٔ اشتعال', 'Flash point', '°C', NULL, 40),
    ('distillation_95', 'decimal', 'دمای تقطیر ۹۵٪', 'Distillation, 95 % recovered', '°C', NULL, 50),
    ('cfpp', 'decimal', 'نقطهٔ انسداد فیلتر سرد', 'Cold filter plugging point', '°C', NULL, 60),
    ('biodiesel', 'decimal', 'سهم بیودیزل', 'Biodiesel content', '% vol', NULL, 70),
    ('winter_grade', 'boolean', 'گرید زمستانی', 'Winter grade', NULL, NULL, 80),
    ('declared_standard', 'short_text', 'استاندارد اعلام‌شده', 'Declared standard', NULL, NULL, 90),
    ('notes', 'long_text', 'توضیحات فنی', 'Technical notes', NULL, NULL, 100)
    ) AS a (k, t, fa, en, u, o, n),
         catalog_template_version v JOIN catalog_category c USING (category_id)
   WHERE c.code = 'diesel' AND v.version_no = 1;
INSERT INTO catalog_document_requirement (requirement_id, template_version_id, requirement_key, label_fa, label_en, party, display_order)
  SELECT gen_random_uuid(), v.template_version_id, d.k, d.fa, d.en, d.p, d.n
    FROM (VALUES
    ('analysis_certificate', 'گواهی آنالیز', 'Certificate of analysis', 'organizer', 10),
    ('participant_licence', 'مجوز فعالیت شرکت‌کننده', 'Participant''s operating licence', 'participant', 20)
    ) AS d (k, fa, en, p, n),
         catalog_template_version v JOIN catalog_category c USING (category_id)
   WHERE c.code = 'diesel' AND v.version_no = 1;

-- The other initial categories start with an empty template: no attribute, and every active unit
-- and packaging type (an empty list means no restriction). Admin adds attributes as needed.
INSERT INTO catalog_template_version (template_version_id, category_id, version_no, status, created_by)
  SELECT gen_random_uuid(), c.category_id, 1, 'draft', 'system:initial-catalog'
    FROM catalog_category c
   WHERE NOT EXISTS (SELECT 1 FROM catalog_template_version v WHERE v.category_id = c.category_id);

UPDATE catalog_template_version SET status = 'published', published_by = 'system:initial-catalog', published_at = clock_timestamp()
 WHERE status = 'draft' AND created_by = 'system:initial-catalog';

INSERT INTO catalog_audit (audit_id, entity_type, entity_id, action, operator_id, after_value)
  SELECT gen_random_uuid(), 'template_version', template_version_id::text, 'published', 'system:initial-catalog',
         jsonb_build_object('category_id', category_id, 'version_no', version_no)
    FROM catalog_template_version WHERE created_by = 'system:initial-catalog';
