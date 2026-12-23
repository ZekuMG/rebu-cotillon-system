import React, { useId } from 'react';
import { Cake, ChevronRight } from 'lucide-react';
import './birthdayNotice.css';

export default function BirthdayNotice({ members = [], onViewMembers, onViewMember }) {
  const titleId = useId();
  if (!members.length) return null;
  return (
    <section className="dashboard-birthday-notice" aria-labelledby={titleId}>
      <Cake size={20} className="dashboard-birthday-icon" aria-hidden="true" />
      <div className="dashboard-birthday-content" aria-live="polite" aria-atomic="true">
        <div className="dashboard-birthday-heading">
          <h3 id={titleId}>Cumpleaños de hoy</h3>
          <span>{members.length} {members.length === 1 ? 'socio' : 'socios'}</span>
        </div>
        <ul className="dashboard-birthday-members" tabIndex={members.length > 4 ? 0 : undefined} aria-label="Socios que cumplen años hoy">
          {members.map((member) => {
            const number = member.memberNumber ?? member.member_number;
            return (
              <li key={member.id}>
                {onViewMember && member.id != null ? (
                  <button type="button" className="dashboard-birthday-member"
                    aria-label={`Abrir ficha de ${member.name || 'socio sin nombre'}${number != null && number !== '' ? `, socio #${String(number).padStart(4, '0')}` : ''}`}
                    onClick={() => onViewMember(member)}>
                    {member.name || 'Socio sin nombre'}
                  </button>
                ) : <span>{member.name || 'Socio sin nombre'}</span>}
                {number != null && number !== '' && <span className="dashboard-birthday-number">#{String(number).padStart(4, '0')}</span>}
              </li>
            );
          })}
        </ul>
      </div>
      {onViewMembers && <button type="button" className="dashboard-birthday-action" onClick={onViewMembers}>
        Ver socios <ChevronRight size={14} aria-hidden="true" />
      </button>}
    </section>
  );
}
