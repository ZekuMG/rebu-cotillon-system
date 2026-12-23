import React, { useId } from 'react';
import { Instagram } from 'lucide-react';
import { normalizeMemberBirthDate } from '../../utils/memberBirthDate';

export default function MemberFormFields({ data, onChange, duplicateMember }) {
  const id = useId();
  const needsDni = Boolean(duplicateMember && !String(data.dni || '').trim());
  return <>
    <div className="compact-form-field">
      <label htmlFor={`${id}-name`}>Nombre Completo *</label>
      <input id={`${id}-name`} name="name" type="text" required autoComplete="off" data-dialog-initial-focus
        placeholder="Ej.: Juan Pérez…" value={data.name || ''} onChange={(event) => onChange({ name: event.target.value })}
        aria-describedby={needsDni ? `${id}-duplicate` : undefined} />
    </div>
    {needsDni && <p id={`${id}-duplicate`} role="alert" className="compact-form-error">Socio duplicado, elegir otro nombre o introducir DNI.</p>}
    <div className="compact-form-row">
      <div className="compact-form-field">
        <label htmlFor={`${id}-dni`}>DNI {duplicateMember ? '*' : '(opcional)'}</label>
        <input id={`${id}-dni`} name="dni" type="text" inputMode="numeric" autoComplete="off" spellCheck={false}
          required={Boolean(duplicateMember)} aria-invalid={needsDni} aria-describedby={needsDni ? `${id}-duplicate` : undefined}
          placeholder="Sin puntos…" value={data.dni || ''} onChange={(event) => onChange({ dni: event.target.value })} />
      </div>
      <div className="compact-form-field">
        <label htmlFor={`${id}-phone`}>Teléfono (opcional)</label>
        <input id={`${id}-phone`} name="phone" type="tel" autoComplete="off" placeholder="Cód. de área + número…"
          value={data.phone || ''} onChange={(event) => onChange({ phone: event.target.value })} />
      </div>
    </div>
    <div className="compact-form-field">
      <label htmlFor={`${id}-birth-date`}>Fecha de nacimiento (opcional)</label>
      <input id={`${id}-birth-date`} name="birthDate" type="date" autoComplete="off"
        min="0001-01-01" max={normalizeMemberBirthDate(new Date())}
        value={data.birthDate || ''} onChange={(event) => onChange({ birthDate: event.target.value })} />
    </div>
    <div className="compact-form-row member-contact-row">
      <div className="compact-form-field">
        <label htmlFor={`${id}-email`}>Correo Electrónico</label>
        <input id={`${id}-email`} name="email" type="email" autoComplete="off" spellCheck={false} placeholder="ejemplo@email.com…"
          value={data.email || ''} onChange={(event) => onChange({ email: event.target.value })} />
      </div>
      <div className="compact-form-field">
        <label htmlFor={`${id}-points`}>Puntos (ajuste manual)</label>
        <input id={`${id}-points`} name="points" type="number" autoComplete="off" className="compact-form-number" placeholder="0"
          value={data.points ?? 0} onChange={(event) => onChange({ points: event.target.value })} />
      </div>
    </div>
    <section className="member-social-fields" aria-labelledby={`${id}-instagram-title`}>
      <div className="member-social-heading">
        <h4 id={`${id}-instagram-title`}><Instagram size={13} aria-hidden="true" /> Instagram</h4>
        <label className="compact-form-checkbox"><input type="checkbox" name="instagramConnected" checked={Boolean(data.instagramConnected)}
          onChange={(event) => onChange({ instagramConnected: event.target.checked })} /> Confirmado</label>
      </div>
      <div className="compact-form-field">
        <label htmlFor={`${id}-instagram`}>Usuario de Instagram</label>
        <input id={`${id}-instagram`} name="instagramHandle" type="text" autoComplete="off" spellCheck={false} placeholder="@usuario…"
          value={data.instagramHandle || ''} onChange={(event) => onChange({ instagramHandle: event.target.value })} />
      </div>
      <div className="compact-form-field">
        <label htmlFor={`${id}-instagram-notes`}>Nota interna de Instagram</label>
        <textarea id={`${id}-instagram-notes`} name="instagramNotes" rows={2} placeholder="Nota opcional…"
          value={data.instagramNotes || ''} onChange={(event) => onChange({ instagramNotes: event.target.value })} />
      </div>
      <p className="compact-form-help">La confirmación permite validar promociones que requieren Instagram, como REBUINSTA.</p>
    </section>
    <div className="compact-form-field">
      <label htmlFor={`${id}-notes`}>Notas / Extra</label>
      <textarea id={`${id}-notes`} name="extraInfo" rows={2} autoComplete="off" placeholder="Información adicional…"
        value={data.extraInfo || ''} onChange={(event) => onChange({ extraInfo: event.target.value })} />
    </div>
  </>;
}
