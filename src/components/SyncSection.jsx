import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Database, ExternalLink, Github, Laptop, Mail, RefreshCw, Smartphone } from 'lucide-react';
import { useStore } from '../store/store';
import { createGist, encryptSnapshot, findGist, getConfig, getStatus, isConfigured, providerOf, pullRemote, pushRemote, setConfig, snapshot, subscribeStatus } from '../lib/sync';
import { builtInProject, builtInUrl, projectOf, sendCode, sendPasswordReset, signInPassword, signOutSupabase, signUpPassword, verifyCode } from '../lib/supabaseSync';
import { fetchRemote } from './SyncManager';
import { createSeed } from '../lib/seed';
import { Button, Field, inputCls } from './ui';

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

/** Éléments présents sur cet appareil mais absents de l'instantané distant (ajoutés ici avant la synchronisation). */
export function localOnly(state, remote) {
  const parts = [
    ['goals', 'objectif'],
    ['milestones', 'étape'],
    ['tasks', 'tâche'],
    ['habits', 'événement'],
    ['timeEntries', 'temps saisi'],
  ];
  const out = { total: 0, items: [] };
  for (const [k, name] of parts) {
    const ids = new Set((remote?.[k] || []).map((x) => x.id));
    const n = (state[k] || []).filter((x) => !ids.has(x.id)).length;
    if (n) {
      out.total += n;
      out.items.push(`${n} ${name}${n > 1 && !name.endsWith('s') ? 's' : ''}`);
    }
  }
  out.label = out.items.join(', ');
  return out;
}

export function useSyncStatus() {
  const [st, setSt] = useState(getStatus());
  useEffect(() => subscribeStatus(setSt), []);
  return st;
}

/**
 * Reprise après une erreur réparable sur cet appareil : phrase secrète changée sur un autre appareil,
 * ou session fermée (« se déconnecter de tous les appareils », mot de passe changé…).
 */
function RepairSync({ sync, error }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const phrase = /Phrase secrète incorrecte/i.test(error);
  const session = !phrase && providerOf(sync) === 'supabase' && /Session Supabase expirée|reconnectez/i.test(error);
  if (!phrase && !session) return null;
  const submit = async () => {
    if (!value) return;
    setBusy(true);
    setMsg('');
    try {
      if (phrase) {
        const next = { ...sync, passphrase: value };
        await fetchRemote(next); // vérifie que la phrase ouvre bien les données
        setConfig(next);
      } else {
        const user = await signInPassword(sync, sync.email, value);
        if (user?.id !== sync.userId) throw new Error('Ce mot de passe ouvre un autre compte.');
        setConfig({ ...sync });
      }
      window.dispatchEvent(new Event('stepstime-sync'));
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="repair-sync space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-2 dark:border-amber-500/30 dark:bg-amber-500/10">
      <Field label={phrase ? 'Phrase secrète changée sur un autre appareil ? Saisissez la nouvelle :' : `Session fermée : mot de passe du compte ${sync.email}`}>
        <input type="password" autoComplete={phrase ? 'off' : 'current-password'} className={inputCls} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <Button size="sm" variant="primary" disabled={busy || !value} onClick={submit} className="max-sm:w-full max-sm:justify-center">
        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> {phrase ? 'Utiliser cette phrase' : 'Se reconnecter'}
      </Button>
      {msg && <p className="text-red-600 dark:text-red-400">{msg}</p>}
    </div>
  );
}

/** Premier branchement d'un compte neuf sur un espace qui contient déjà des données. */
function FreshAccountChoice({ state, busy, onEmpty, onSend, onCancel }) {
  const own = localOnly(state, null);
  return (
    <div className="fresh-account space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs dark:border-amber-500/30 dark:bg-amber-500/10">
      <p className="font-medium">Ce compte est neuf, mais cet espace contient déjà des données ({own.label}). Que faire ?</p>
      <Button
        size="sm"
        variant="primary"
        disabled={busy}
        className="w-full justify-center"
        onClick={() =>
          window.confirm(`Effacer ${own.label} de cet espace et commencer vide ? Si ces données appartiennent à quelqu’un d’autre, vérifiez qu’elles sont bien dans son compte (ou annulez et utilisez « Ajouter un utilisateur »).`) && onEmpty()
        }
      >
        Commencer vide (nouvelle personne)
      </Button>
      <Button
        size="sm"
        disabled={busy}
        className="w-full justify-center"
        onClick={() => window.confirm(`Envoyer ${own.label} vers ce compte ? Choisissez cela seulement si ces données sont bien les vôtres.`) && onSend()}
      >
        Envoyer les données de cet appareil vers ce compte
      </Button>
      <button type="button" disabled={busy} className="block w-full text-center text-zinc-500 underline" onClick={onCancel}>
        Annuler
      </button>
      <p className="text-zinc-500">
        « Commencer vide » vide cet espace sur cet appareil ; si ces données appartiennent à quelqu’un d’autre, elles restent dans son propre compte. Pour que chacun garde son espace sur le même appareil, utilisez plutôt la pastille › « Ajouter un utilisateur ».
      </p>
    </div>
  );
}

/** Section « Synchronisation PC ↔ téléphone » des paramètres. */
export default function SyncSection() {
  const { state, actions } = useStore();
  const st = useSyncStatus();
  const [cfg, setCfg] = useState(getConfig());
  const [token, setToken] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [pending, setPending] = useState(null); // { cfg, remote } : choix lors de la première connexion
  const [provider, setProvider] = useState('supabase');
  const [sbUrl, setSbUrl] = useState('');
  const [sbKey, setSbKey] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [authMode, setAuthMode] = useState('password'); // 'password' | 'code' (code : SMTP personnel requis)
  const [accountPw, setAccountPw] = useState('');

  const sbProject = { url: sbUrl, key: sbKey };

  const askCode = async () => {
    if (!projectOf(sbProject).url || !projectOf(sbProject).key) return setMsg('Renseignez l’URL du projet et la clé publique (Supabase → Project Settings → API Keys).');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setMsg('Adresse e-mail invalide.');
    setBusy(true);
    setMsg('');
    try {
      await sendCode(sbProject, email);
      setCodeSent(true);
      setMsg('Code envoyé : consultez votre boîte mail (et les indésirables).');
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const checkProject = () => {
    if (!projectOf(sbProject).url || !projectOf(sbProject).key) return 'Renseignez l’URL du projet et la clé publique (Supabase → Project Settings → API Keys).';
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return 'Adresse e-mail invalide.';
    return '';
  };

  /** Connexion (getUser renvoie l'utilisateur Supabase, ou null s'il faut d'abord confirmer l'e-mail). */
  const connectSupabase = async (getUser) => {
    const err = checkProject();
    if (err) return setMsg(err);
    if (pass.length < 8) return setMsg('Choisissez une phrase secrète de 8 caractères minimum (la même sur chaque appareil).');
    setBusy(true);
    setMsg('');
    try {
      const user = await getUser();
      if (!user) {
        setMsg('Compte créé. Ouvrez l’e-mail « Confirm your email address » reçu de Supabase, cliquez sur le lien, puis revenez ici et cliquez sur « Se connecter ».');
        return;
      }
      const { url, key } = projectOf(sbProject);
      const c = { provider: 'supabase', url: builtInUrl() ? undefined : url, key: builtInProject() ? undefined : key, email: user.email || email.trim(), userId: user.id, passphrase: pass };
      const text = await pullRemote(c);
      if (!text) {
        // Compte neuf : si cet espace contient déjà des données (peut-être celles d'une autre personne),
        // on demande avant de les envoyer vers ce compte.
        if (localOnly(state, null).total > 0) setPending({ cfg: c, remote: null, fresh: true });
        else {
          await pushRemote(c, await encryptSnapshot(snapshot(state), pass));
          finish(c, 'Synchronisation Supabase activée : vos données de cet appareil sont envoyées (chiffrées).');
        }
      } else {
        const remote = await fetchRemote(c);
        setPending({ cfg: c, remote });
      }
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const connect = async () => {
    if (!token.trim() || pass.length < 8) return setMsg('Renseignez le jeton GitHub et une phrase secrète de 8 caractères minimum.');
    setBusy(true);
    setMsg('');
    try {
      const base = { token: token.trim(), passphrase: pass };
      const gistId = await findGist(base.token);
      if (!gistId) {
        const id = await createGist(base.token, await encryptSnapshot(snapshot(state), pass));
        finish({ ...base, gistId: id }, 'Synchronisation activée : vos données de cet appareil sont envoyées (chiffrées).');
      } else {
        const remote = await fetchRemote({ ...base, gistId });
        if (!remote) finish({ ...base, gistId }, 'Synchronisation activée.');
        else setPending({ cfg: { ...base, gistId }, remote });
      }
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const finish = (c, text) => {
    setConfig(c);
    setCfg(c);
    setPending(null);
    setToken('');
    setPass('');
    setCode('');
    setCodeSent(false);
    setAccountPw('');
    setMsg(text);
  };

  const sync = getConfig();
  const lastSync = st.lastSyncAt ? new Date(st.lastSyncAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : null;

  return (
    <section>
      <h4 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        <Laptop className="h-3.5 w-3.5" />
        <RefreshCw className="h-3 w-3" />
        <Smartphone className="h-3.5 w-3.5" /> Synchronisation PC ↔ téléphone
      </h4>

      {pending?.fresh ? (
        <FreshAccountChoice
          state={state}
          busy={busy}
          onEmpty={async () => {
            setBusy(true);
            try {
              actions.resetData();
              const empty = snapshot({ ...state, ...createSeed(state.theme), tombstones: {} });
              await pushRemote(pending.cfg, await encryptSnapshot(empty, pending.cfg.passphrase));
              finish(pending.cfg, 'Compte prêt : cet espace repart vide pour ce compte. Les données précédentes restent dans leur propre compte.');
            } catch (e) {
              setMsg(e.message);
            } finally {
              setBusy(false);
            }
          }}
          onSend={async () => {
            setBusy(true);
            try {
              await pushRemote(pending.cfg, await encryptSnapshot(snapshot(state), pending.cfg.passphrase));
              finish(pending.cfg, 'Synchronisation activée : les données de cet appareil sont envoyées vers ce compte (chiffrées).');
            } catch (e) {
              setMsg(e.message);
            } finally {
              setBusy(false);
            }
          }}
          onCancel={async () => {
            await signOutSupabase(pending.cfg);
            setPending(null);
            setMsg('Connexion annulée : rien n’a été envoyé.');
          }}
        />
      ) : pending ? (
        (() => {
          const own = localOnly(state, pending.remote.snap);
          const replace = (
            <Button
              key="r"
              size="sm"
              variant={own.total ? undefined : 'primary'}
              className="w-full justify-center"
              onClick={() => {
                if (own.total && !window.confirm(`Remplacer les données de cet appareil ? ${own.label} ajouté(s) ici seront supprimé(s).`)) return;
                actions.replaceWithSync(pending.remote.snap);
                finish(pending.cfg, 'Données récupérées depuis la synchronisation.');
              }}
            >
              Récupérer les données synchronisées (remplace celles de cet appareil)
            </Button>
          );
          const merge = (
            <Button
              key="m"
              size="sm"
              variant={own.total ? 'primary' : undefined}
              className="w-full justify-center"
              onClick={() => {
                actions.applySync(pending.remote.snap);
                finish(pending.cfg, own.total ? `Données fusionnées : ${own.label} envoyé(s) vers la synchronisation.` : 'Données fusionnées.');
              }}
            >
              Fusionner avec les données de cet appareil{own.total ? ` (garde et envoie ${own.label})` : ''}
            </Button>
          );
          return (
            <div className="space-y-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs dark:border-indigo-500/30 dark:bg-indigo-500/10">
              <p className="font-medium">Des données synchronisées existent déjà ({pending.remote.snap.goals.length} objectif(s)). Que faire sur cet appareil ?</p>
              {own.total ? [merge, replace] : [replace, merge]}
              <p className="text-zinc-500">
                {own.total
                  ? `Cet appareil contient ${own.label} absent(s) de la synchronisation : « Fusionner » les garde et les envoie vers vos autres appareils.`
                  : 'Conseil : sur un nouveau téléphone, choisissez « Récupérer » pour reprendre exactement les données du PC.'}
              </p>
            </div>
          );
        })()
      ) : isConfigured(sync) ? (
        <div className="space-y-2 rounded-lg bg-zinc-50 p-3 text-xs dark:bg-zinc-800/60">
          <div className="flex items-center gap-2">
            {st.state === 'error' ? (
              <AlertTriangle className="h-4 w-4 text-red-500" />
            ) : st.state === 'syncing' ? (
              <RefreshCw className="h-4 w-4 animate-spin text-indigo-500" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            )}
            <span className="font-medium">
              {st.state === 'error' ? 'Erreur de synchronisation' : st.state === 'syncing' ? 'Synchronisation…' : 'Synchronisation active'}
            </span>
          </div>
          {st.error && <p className="text-red-600 dark:text-red-400">{st.error}</p>}
          {st.state === 'error' && st.error && <RepairSync sync={sync} error={st.error} />}
          <p className="text-zinc-500">
            {providerOf(sync) === 'supabase' ? <>Via Supabase ({sync.email}). </> : <>Via GitHub (gist privé). </>}
            {lastSync ? `Dernier échange : ${lastSync}` : 'En attente du premier échange.'} Automatique à l'ouverture, au retour sur l'app et après
            chaque modification. Données chiffrées avec votre phrase secrète.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => window.dispatchEvent(new Event('stepstime-sync'))}>
              <RefreshCw className="h-3.5 w-3.5" /> Synchroniser maintenant
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (window.confirm('Arrêter la synchronisation sur cet appareil ? Les données locales sont conservées.')) {
                  if (providerOf(sync) === 'supabase') signOutSupabase(sync);
                  setConfig(null);
                  setCfg(null);
                }
              }}
            >
              Déconnecter cet appareil
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-lg bg-zinc-50 p-3 text-xs dark:bg-zinc-800/60">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-200/70 p-1 dark:bg-zinc-900">
            {[
              ['supabase', Database, 'Supabase'],
              ['github', Github, 'GitHub'],
            ].map(([id, Icon, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setProvider(id);
                  setMsg('');
                }}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 font-medium ${
                  provider === id ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-100' : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
          {provider === 'supabase' ? (
            <>
              <p className="text-zinc-600 dark:text-zinc-400">
                Connexion par e-mail et mot de passe, échanges instantanés entre appareils. Les données restent chiffrées avec votre phrase secrète : Supabase ne voit
                qu'un texte illisible.
              </p>
              {!builtInUrl() && (
                <Field label="URL du projet Supabase">
                  <input className={inputCls} value={sbUrl} onChange={(e) => setSbUrl(e.target.value)} placeholder="https://xxxx.supabase.co" autoComplete="off" />
                </Field>
              )}
              {!builtInProject() && (
                <Field label="Clé publique (Supabase → Project Settings → API Keys → publishable)">
                  <input className={inputCls} value={sbKey} onChange={(e) => setSbKey(e.target.value)} placeholder="sb_publishable_…" autoComplete="off" />
                </Field>
              )}
              <Field label="Adresse e-mail">
                <div className="flex gap-2">
                  <input type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="vous@exemple.com" autoComplete="email" />
                  {authMode === 'code' && (
                    <Button size="sm" disabled={busy} onClick={askCode} className="shrink-0">
                      <Mail className="h-3.5 w-3.5" /> {codeSent ? 'Renvoyer' : 'Recevoir le code'}
                    </Button>
                  )}
                </div>
              </Field>
              {authMode === 'password' ? (
                <Field label="Mot de passe du compte Supabase">
                  <input type="password" autoComplete="current-password" className={inputCls} value={accountPw} onChange={(e) => setAccountPw(e.target.value)} />
                </Field>
              ) : (
                codeSent && (
                  <Field label="Code reçu par e-mail">
                    <input inputMode="numeric" autoComplete="one-time-code" className={inputCls} value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
                  </Field>
                )
              )}
              {(authMode === 'password' || codeSent) && (
                <>
                  <Field label="Phrase secrète de chiffrement (8 caractères minimum, la même sur chaque appareil)">
                    <input type="password" autoComplete="new-password" className={inputCls} value={pass} onChange={(e) => setPass(e.target.value)} />
                  </Field>
                  <p className="text-zinc-500">
                    Le mot de passe ouvre votre compte Supabase ; la phrase secrète chiffre vos données et n’est jamais envoyée. Choisissez-les différents.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {authMode === 'password' ? (
                      <>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={busy}
                          onClick={() => (accountPw ? connectSupabase(() => signInPassword(sbProject, email, accountPw)) : setMsg('Saisissez le mot de passe du compte.'))}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Se connecter
                        </Button>
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            accountPw.length >= 8
                              ? connectSupabase(() => signUpPassword(sbProject, email, accountPw))
                              : setMsg('Choisissez un mot de passe de compte de 8 caractères minimum.')
                          }
                        >
                          Créer le compte (première fois)
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() =>
                          /^\d{6,10}$/.test(code.replace(/\s/g, '')) ? connectSupabase(() => verifyCode(sbProject, email, code)) : setMsg('Saisissez le code à chiffres reçu par e-mail.')
                        }
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Activer la synchronisation
                      </Button>
                    )}
                  </div>
                </>
              )}
              {authMode === 'password' && (
                <button
                  type="button"
                  className="mr-3 text-indigo-600 underline dark:text-indigo-400"
                  disabled={busy}
                  onClick={async () => {
                    const err = checkProject();
                    if (err) return setMsg(err === 'Adresse e-mail invalide.' ? 'Saisissez d’abord l’adresse e-mail du compte.' : err);
                    setBusy(true);
                    setMsg('');
                    try {
                      await sendPasswordReset(sbProject, email);
                      setMsg(`Lien envoyé à ${email.trim()} (pensez aux indésirables). Ouvrez-le : Time-Out vous demandera le nouveau mot de passe, puis connectez-vous ici avec lui.`);
                    } catch (e) {
                      setMsg(e.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Mot de passe oublié ?
                </button>
              )}
              <button
                type="button"
                className="text-zinc-500 underline"
                onClick={() => {
                  setAuthMode(authMode === 'password' ? 'code' : 'password');
                  setMsg('');
                }}
              >
                {authMode === 'password' ? 'Utiliser plutôt un code reçu par e-mail (SMTP personnel requis)' : 'Utiliser plutôt e-mail + mot de passe'}
              </button>
            </>
          ) : (
          <>
          <ol className="list-decimal space-y-1 pl-4 text-zinc-600 dark:text-zinc-400">
            <li>
              Créez un jeton GitHub{' '}
              <a href={TOKEN_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium text-indigo-600 underline dark:text-indigo-400">
                ici <ExternalLink className="h-3 w-3" />
              </a>{' '}
              : nom « Time-Out », expiration au choix, <b>Permissions → Account → Gists : Read and write</b> (rien d'autre).
            </li>
            <li>Choisissez une phrase secrète : la même sur le PC et le téléphone. Elle chiffre vos données et ne peut pas être récupérée.</li>
            <li>Saisissez les deux ci-dessous, sur chaque appareil.</li>
          </ol>
          <Field label="Jeton GitHub">
            <input type="password" autoComplete="off" className={inputCls} value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" />
          </Field>
          <Field label="Phrase secrète (8 caractères minimum)">
            <input type="password" autoComplete="new-password" className={inputCls} value={pass} onChange={(e) => setPass(e.target.value)} />
          </Field>
          <Button size="sm" variant="primary" disabled={busy} onClick={connect}>
            {busy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Activer la synchronisation
          </Button>
          </>
          )}
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-zinc-500">{msg}</p>}
    </section>
  );
}
