import { useEffect } from 'react';
import { colorFor, initials } from './util.js';

export function Avatar({ user, size = 36 }) {
  return (
    <div
      className="avatar"
      style={{ width: size, height: size, background: colorFor(user?.id), fontSize: size * 0.4 }}
      aria-hidden
    >
      {initials(user?.name)}
    </div>
  );
}

export function PresenceDot({ online }) {
  return <span className={`presence ${online ? 'on' : ''}`} title={online ? 'Online' : 'Away'} />;
}

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
