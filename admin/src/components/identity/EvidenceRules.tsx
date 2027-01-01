import { useEffect, useRef, useState } from "react";
import {
  CHARACTER_LABELS, countriesFor, countryOf, numberShape, PARTY_LABELS, readRule, SCHEME_LABELS, SCHEMES, schemesFor, withScheme,
  type Characters, type EvidenceRule, type PartyType, type RuleForm, type RuleProblems, type Scheme,
} from "../../lib/evidence-policy-view";
import { CheckField } from "../marketplace/CatalogControls";
import styles from "../legal/legal.module.css";
import { Button } from "../ui/Button";
import { FieldGrid, SelectInput, TextInput } from "../ui/Field";
import records from "../ui/Records.module.css";
import { StatusBanner } from "../ui/StatusBanner";

const PAGE = 25;
const nameOf = (rule: EvidenceRule) => `${SCHEME_LABELS[rule.scheme]}، ${countryOf(rule.issuingCountry)}`;

/** The documents that a version accepts. `actions` are for a version that is still being written. */
export function EvidenceRules(props: { rules: readonly EvidenceRule[]; label: string; actions?: { disabled: boolean; onEdit: (at: number) => void; onRemove: (at: number) => void } }) {
  const { rules, actions } = props;
  const [shown, setShown] = useState(PAGE);
  return (
    <>
      <div className={records.wrap}>
        <table className={records.table} role="table" aria-label={props.label}>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">مدرک</th>
              <th role="columnheader" scope="col">صادرکننده</th>
              <th role="columnheader" scope="col">قالب شماره</th>
              <th role="columnheader" scope="col">کاربرد</th>
              {actions ? <th role="columnheader" scope="col">کارها</th> : null}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rules.slice(0, shown).map((rule, at) => (
              <tr key={[rule.partyType, rule.scheme, rule.issuingCountry, rule.jurisdiction, rule.issuingAuthority].join("|")} role="row" className={records.row}>
                <td role="cell"><span className={records.title}>{SCHEME_LABELS[rule.scheme]}</span><span className={records.sub}>{PARTY_LABELS[rule.partyType]}</span></td>
                <td role="cell">
                  <span className={records.phoneLabel}>صادرکننده: </span>{countryOf(rule.issuingCountry)}
                  {rule.jurisdiction ? <span className={records.sub}>حوزه: <bdi dir="ltr">{rule.jurisdiction}</bdi></span> : null}
                  {rule.issuingAuthority ? <span className={records.sub}>مرجع: <bdi dir="ltr">{rule.issuingAuthority}</bdi></span> : null}
                </td>
                <td role="cell"><span className={records.phoneLabel}>قالب شماره: </span>{numberShape(rule)}</td>
                <td role="cell"><span className={records.phoneLabel}>کاربرد: </span>{rule.canEstablishParty ? "به‌تنهایی کافی" : "فقط در کنار مدرک دیگر"}</td>
                {actions ? (
                  <td role="cell">
                    <div className={records.confirm}>
                      <Button variant="secondary" disabled={actions.disabled} aria-label={`ویرایش ${nameOf(rule)}`} onClick={() => actions.onEdit(at)}>ویرایش</Button>
                      <Button variant="ghost" disabled={actions.disabled} aria-label={`حذف ${nameOf(rule)}`} onClick={() => actions.onRemove(at)}>حذف</Button>
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rules.length > shown ? (
        <div className={records.confirm}>
          <Button variant="secondary" onClick={() => setShown(shown + PAGE)}>نمایش قاعده‌های بعدی</Button>
          <span>{shown.toLocaleString("fa-IR")} از {rules.length.toLocaleString("fa-IR")} قاعده</span>
        </div>
      ) : null}
    </>
  );
}

/** One rule in fields. The number is described by its characters and length, so nobody writes a pattern. */
export function EvidenceRuleForm(props: { title: string; start: RuleForm; others: readonly EvidenceRule[]; onDone: (rule: EvidenceRule) => void; onCancel: () => void }) {
  const [form, setForm] = useState(props.start);
  const [problems, setProblems] = useState<RuleProblems>({});
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const shape = SCHEMES[form.scheme];
  const set = (more: Partial<RuleForm>) => { setForm({ ...form, ...more }); setProblems({}); };
  function partyType(next: PartyType) {
    const schemes = schemesFor(next);
    setForm(withScheme({ ...form, partyType: next }, schemes.includes(form.scheme) ? form.scheme : schemes[0]));
    setProblems({});
  }
  function done() {
    const read = readRule(form, props.others);
    setProblems(read.problems);
    if (read.rule) props.onDone(read.rule);
  }
  return (
    <div role="group" aria-label={props.title} className={styles.fields} data-evidence-rule>
      <h3 ref={heading} tabIndex={-1} className={styles.question}>{props.title}</h3>
      <FieldGrid>
        <SelectInput label="مدرک برای" requirement="required" value={form.partyType} onChange={(event) => partyType(event.target.value as PartyType)}>
          {(Object.keys(PARTY_LABELS) as PartyType[]).map((id) => <option key={id} value={id}>{PARTY_LABELS[id]}</option>)}
        </SelectInput>
        <SelectInput label="نوع مدرک" requirement="required" value={form.scheme} onChange={(event) => { setForm(withScheme(form, event.target.value as Scheme)); setProblems({}); }}>
          {schemesFor(form.partyType).map((id) => <option key={id} value={id}>{SCHEME_LABELS[id]}</option>)}
        </SelectInput>
        {shape.country ? (
          <SelectInput label="کشور صادرکننده" requirement="required" value={form.issuingCountry} error={problems.issuingCountry} onChange={(event) => set({ issuingCountry: event.target.value })}>
            <option value="">انتخاب کنید</option>
            {countriesFor(form.scheme).map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}
          </SelectInput>
        ) : null}
        {shape.jurisdiction !== "none" ? (
          <TextInput label="حوزهٔ صدور یا ثبت" requirement={shape.jurisdiction} ltr autoComplete="off" value={form.jurisdiction} error={problems.jurisdiction}
            hint="کد کشور؛ اگر منطقه‌ای است، با خط تیره و کد منطقه." onChange={(event) => set({ jurisdiction: event.target.value })} />
        ) : null}
        {shape.authority ? (
          <TextInput label="کد مرجع صادرکننده" requirement="required" ltr autoComplete="off" value={form.issuingAuthority} error={problems.issuingAuthority}
            hint="نام کوتاه و ثابت مرجع با حرف انگلیسی، رقم، خط تیره یا زیرخط." onChange={(event) => set({ issuingAuthority: event.target.value })} />
        ) : null}
        <SelectInput label="نویسه‌های شمارهٔ مدرک" requirement="required" value={form.characters} error={problems.characters} onChange={(event) => set({ characters: event.target.value as Characters | "" })}>
          <option value="">انتخاب کنید</option>
          {(Object.keys(CHARACTER_LABELS) as Characters[]).map((id) => <option key={id} value={id}>{CHARACTER_LABELS[id]}</option>)}
        </SelectInput>
        <TextInput label="کمترین طول شماره" requirement="required" ltr inputMode="numeric" autoComplete="off" value={form.minLength} error={problems.minLength} onChange={(event) => set({ minLength: event.target.value })} />
        <TextInput label="بیشترین طول شماره" requirement="required" ltr inputMode="numeric" autoComplete="off" value={form.maxLength} error={problems.maxLength}
          hint="طول بدون فاصله، خط تیره و نقطه حساب می‌شود." onChange={(event) => set({ maxLength: event.target.value })} />
      </FieldGrid>
      {shape.supporting
        ? <p>این مدرک هویت را به‌تنهایی ثابت نمی‌کند و فقط در کنار مدرک دیگری پذیرفته می‌شود.</p>
        : <CheckField label="این مدرک برای شناسایی به‌تنهایی کافی است" checked={form.canEstablishParty} onChange={(on) => set({ canEstablishParty: on })} />}
      {problems.rule ? <StatusBanner tone="error">{problems.rule}</StatusBanner> : null}
      <div className={records.confirm}>
        <Button variant="ghost" onClick={props.onCancel}>انصراف</Button>
        <Button variant="primary" onClick={done}>گذاشتن در پیش‌نویس</Button>
      </div>
    </div>
  );
}
