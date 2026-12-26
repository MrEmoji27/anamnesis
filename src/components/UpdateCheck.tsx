import { useEffect, useRef, useState } from 'react';
import { checkForUpdate, type UpdateAnswer } from '../services/updateCheck';
import { openOutside } from '../services/projectLinks';
import { APP_VERSION } from '../version';

/** Settings, About: the button that asks, and what came back. */
export function UpdateCheck() {
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<UpdateAnswer | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const ask = async () => {
    if (asking) return;
    setAsking(true);
    setAnswer(null);
    const result = await checkForUpdate();
    if (!alive.current) return;
    setAnswer(result);
    setAsking(false);
  };

  return (
    <div className="update-check">
      <button type="button" className="settings-about-link" onClick={() => void ask()} aria-disabled={asking}>
        {asking ? 'Checking…' : 'Check for updates'}
      </button>
      <p className="update-check__answer" role="status">
        {answer?.status === 'current' && 'You have the newest version.'}
        {answer?.status === 'failed' && 'Could not ask GitHub. Check your connection and try again.'}
        {answer?.status === 'newer' && `Version ${answer.version} is out. You have ${APP_VERSION}.`}
      </p>
      {answer?.status === 'newer' && (
        <button type="button" className="settings-about-link" onClick={() => void openOutside(answer.url)}>
          Get version {answer.version}
        </button>
      )}
      <p className="settings-about-note">
        This asks GitHub for the newest version number, only when you press it.
        Nothing from your diary is sent.
      </p>
    </div>
  );
}
