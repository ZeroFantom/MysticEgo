import {useId,useRef,type ReactNode} from 'react';
import {CircleHelp,X} from 'lucide-react';
import {finishAppearanceTransition} from './appearanceTransition';
import {useLocale} from './presentation';

export function DownloadDialog({name,children}:{name:string;children:ReactNode}) {
  const label=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const t=useLocale();
  function open(){
    finishAppearanceTransition();
    if(dialog.current&&!dialog.current.open)dialog.current.showModal();
  }
  return <>
    <button ref={trigger} type="button" className="btn secondary download-guide-trigger" onClick={open} aria-haspopup="dialog">
      <CircleHelp size={16} aria-hidden="true"/>{t('Как установить')}
    </button>
    <dialog ref={dialog} className="download-guide" aria-labelledby={label}
      onClose={()=>trigger.current?.focus()}>
      <header>
        <h2 id={label}>{t('Установка')} · {name}</h2>
        <form method="dialog"><button autoFocus type="submit" className="btn secondary" aria-label={t('Закрыть')}><X size={19} aria-hidden="true"/></button></form>
      </header>
      <div className="download-guide-body">{children}</div>
    </dialog>
  </>;
}
