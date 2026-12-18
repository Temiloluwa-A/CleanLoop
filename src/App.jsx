import { useEffect, useRef, useState } from 'react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import './App.css';

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const ACTION_LABELS = {
  pool_pickup: 'Join a pickup pool',
  recycler_match: 'Find a recycler',
  compost_guide: 'View composting guidance',
  report_authority: 'Report a hazard',
};

async function getRecentAnalyses(userId) {
  const { data, error } = await supabase
    .from('analyses')
    .select('id, created_at, category, composition, volume_rice_bags, confidence, hazards, summary, safety_notes, recommended_actions')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(5);

  if (error) throw error;
  return data || [];
}

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);

    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.naturalWidth * scale);
      canvas.height = Math.round(image.naturalHeight * scale);
      const context = canvas.getContext('2d');

      if (!context) {
        reject(new Error('This browser could not prepare the photo.'));
        return;
      }

      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('This browser could not prepare the photo.'));
          return;
        }
        resolve(blob);
      }, 'image/jpeg', 0.7);
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('The selected file could not be opened as an image.'));
    };
    image.src = objectUrl;
  });
}

function App() {
  const [session, setSession] = useState(null);
  const [isCheckingSession, setIsCheckingSession] = useState(isSupabaseConfigured);
  const [authMode, setAuthMode] = useState('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [notice, setNotice] = useState('');
  const [isAuthenticating, setIsAuthenticating] = useState(false);

  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const previewReaderRef = useRef(null);
  const [analysis, setAnalysis] = useState(null);
  const [recentAnalyses, setRecentAnalyses] = useState([]);
  const [historyLoadedUserId, setHistoryLoadedUserId] = useState(null);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const isLoadingHistory = Boolean(session?.user?.id && historyLoadedUserId !== session.user.id);

  useEffect(() => {
    if (!supabase) return undefined;

    let active = true;
    const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
        setRecentAnalyses([]);
        setHistoryLoadedUserId(null);
        setHistoryError('');
      }
    });

    supabase.auth.getSession()
      .then(({ data, error: sessionError }) => {
        if (!active) return;
        if (sessionError) setAuthError(sessionError.message);
        setSession(data.session);
      })
      .catch((sessionError) => {
        if (active) setAuthError(sessionError.message);
      })
      .finally(() => {
        if (active) setIsCheckingSession(false);
      });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => () => {
    if (previewReaderRef.current?.readyState === 1) previewReaderRef.current.abort();
  }, []);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) return undefined;

    let active = true;
    getRecentAnalyses(userId)
      .then((rows) => {
        if (active) {
          setRecentAnalyses(rows);
          setHistoryError('');
          setHistoryLoadedUserId(userId);
        }
      })
      .catch((loadError) => {
        if (active) {
          setHistoryError(loadError.message || 'Could not load recent scans.');
          setHistoryLoadedUserId(userId);
        }
      });

    return () => {
      active = false;
    };
  }, [session?.user?.id]);

  async function submitAuth(event) {
    event.preventDefault();
    setAuthError('');
    setNotice('');
    setIsAuthenticating(true);

    try {
      const result = authMode === 'signup'
        ? await supabase.auth.signUp({ email, password })
        : await supabase.auth.signInWithPassword({ email, password });

      if (result.error) throw result.error;
      if (authMode === 'signup' && !result.data.session) {
        setNotice('Check your email to confirm your account, then sign in.');
      }
    } catch (submitError) {
      setAuthError(submitError.message || 'Authentication failed.');
    } finally {
      setIsAuthenticating(false);
    }
  }

  function chooseFile(nextFile) {
    setError('');
    setAnalysis(null);
    setPreviewUrl('');
    if (previewReaderRef.current?.readyState === 1) previewReaderRef.current.abort();
    previewReaderRef.current = null;

    if (!nextFile) {
      setFile(null);
      return;
    }
    if (!ACCEPTED_TYPES.has(nextFile.type)) {
      setFile(null);
      setError('Choose a JPEG, PNG, or WebP photo.');
      return;
    }
    if (nextFile.size > MAX_IMAGE_SIZE) {
      setFile(null);
      setError('Choose a photo smaller than 10 MB.');
      return;
    }

    setFile(nextFile);
    const reader = new FileReader();
    previewReaderRef.current = reader;
    reader.onload = () => {
      if (previewReaderRef.current === reader && typeof reader.result === 'string') {
        setPreviewUrl(reader.result);
        previewReaderRef.current = null;
      }
    };
    reader.onerror = () => {
      if (previewReaderRef.current === reader) {
        setError('The selected photo could not be previewed.');
        previewReaderRef.current = null;
      }
    };
    reader.readAsDataURL(nextFile);
  }

  async function analyzePhoto(event) {
    event.preventDefault();
    if (!file || !session?.user || isAnalyzing) return;

    setError('');
    setAnalysis(null);
    setIsAnalyzing(true);

    try {
      const compressedPhoto = await compressImage(file);
      const photoPath = `${session.user.id}/${crypto.randomUUID()}.jpg`;
      const { error: uploadError } = await supabase.storage
        .from('photos')
        .upload(photoPath, compressedPhoto, {
          contentType: 'image/jpeg',
          upsert: false,
        });

      if (uploadError) throw uploadError;

      const { data, error: functionError } = await supabase.functions.invoke('analyze-photo', {
        body: { photoPath },
      });

      if (functionError) throw functionError;
      if (!data?.ok || !data.analysis) {
        throw new Error(data?.error || 'The analysis service returned an invalid response.');
      }

      setAnalysis({ ...data.analysis, id: data.analysisId, created_at: new Date().toISOString() });
      setFile(null);
      setRecentAnalyses(await getRecentAnalyses(session.user.id));
      setHistoryLoadedUserId(session.user.id);
      setHistoryError('');
    } catch (submitError) {
      setError(submitError.message || 'Could not analyze this photo. Please try again.');
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function signOut() {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setAuthError(signOutError.message);
      return;
    }
    setRecentAnalyses([]);
    setHistoryLoadedUserId(null);
  }

  if (!isSupabaseConfigured) {
    return (
      <main className="setup-screen">
        <Brand />
        <section className="setup-card">
          <p className="eyebrow">LOCAL SETUP</p>
          <h1>Connect CleanLoop to Supabase</h1>
          <p>
            Add <code>SUPABASE_URL</code> and <code>SUPABASE_PUBLISHABLE_KEY</code>
            {' '}to the project-root <code>.env</code>, then restart Vite.
          </p>
          <p className="security-note">
            Never prefix or expose <code>SUPABASE_SECRET_KEY</code> or your Gemini key to the browser.
          </p>
        </section>
      </main>
    );
  }

  if (isCheckingSession) {
    return <main className="setup-screen"><Brand /><p className="muted">Checking your session...</p></main>;
  }

  if (!session) {
    return (
      <main className="setup-screen">
        <Brand />
        <section className="auth-card">
          <p className="eyebrow">CLEANER STREETS START TOGETHER</p>
          <h1>{authMode === 'signup' ? 'Create your account' : 'Welcome back'}</h1>
          <p className="muted">Sign in to analyze a photo and keep your scans together.</p>
          <form onSubmit={submitAuth}>
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
            <label htmlFor="password">Password</label>
            <input id="password" type="password" autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} minLength="6" value={password} onChange={(event) => setPassword(event.target.value)} required />
            {authError && <p className="error-message" role="alert">{authError}</p>}
            {notice && <p className="notice-message" role="status">{notice}</p>}
            <button className="primary-button" type="submit" disabled={isAuthenticating}>
              {isAuthenticating ? 'Please wait...' : authMode === 'signup' ? 'Create account' : 'Sign in'}
            </button>
          </form>
          <button className="text-button" type="button" onClick={() => { setAuthMode(authMode === 'signup' ? 'signin' : 'signup'); setAuthError(''); setNotice(''); }}>
            {authMode === 'signup' ? 'Already have an account? Sign in' : 'New to CleanLoop? Create an account'}
          </button>
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <Brand />
        <div className="account">
          <span className="account-email">{session.user.email}</span>
          <button className="text-button" type="button" onClick={signOut}>Sign out</button>
        </div>
      </header>

      <main className="main-content">
        <section className="intro">
          <p className="eyebrow">A CLEANER STREET STARTS WITH A CLEAR PICTURE</p>
          <h1>Know your waste.<br /><span>Choose your next step.</span></h1>
          <p className="intro-copy">Take a photo of a waste pile to see a practical estimate of what is there and what you can do next.</p>
        </section>

        <section className="scan-grid" aria-label="Waste photo scan">
          <form className="scan-card" onSubmit={analyzePhoto}>
            <div className="card-heading">
              <span className="step-number">01</span>
              <div><h2>Add a photo</h2><p>Use a clear, well-lit photo of the pile.</p></div>
            </div>
            <label className={`photo-picker ${previewUrl ? 'has-preview' : ''}`} htmlFor="waste-photo">
              <input
                id="waste-photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = ''; }}
                disabled={isAnalyzing}
              />
              {previewUrl ? (
                <>
                  <img src={previewUrl} alt="Selected waste pile preview" />
                  <span className="change-photo">Tap to change photo</span>
                </>
              ) : (
                <span className="picker-prompt">
                  <span className="camera-icon" aria-hidden="true">+</span>
                  <strong>Take or choose a photo</strong>
                  <span>JPEG, PNG, or WebP - up to 10 MB</span>
                </span>
              )}
            </label>
            {file && <p className="file-name">{file.name} - {(file.size / 1024 / 1024).toFixed(1)} MB</p>}
            {error && <p className="error-message" role="alert">{error}</p>}
            <button className="primary-button" type="submit" disabled={!file || isAnalyzing}>
              {isAnalyzing ? <><span className="spinner" /> Analyzing photo...</> : 'Analyze this photo'}
            </button>
            <p className="privacy-note">Your photo is stored privately with your account.</p>
          </form>

          <section className="result-card" aria-live="polite" aria-label="Photo analysis">
            {analysis ? (
              <AnalysisResult analysis={analysis} />
            ) : (
              <div className="empty-result">
                <span className="step-number">02</span>
                <p className="eyebrow">YOUR SCAN</p>
                <h2>Your waste breakdown will appear here.</h2>
                <p>CleanLoop estimates visible materials, pile volume, and possible hazards. These are visual estimates, not a substitute for an on-site assessment.</p>
              </div>
            )}
          </section>
        </section>

        <section className="history-section">
          <div className="section-title">
            <div><p className="eyebrow">YOUR RECENT SCANS</p><h2>Scan history</h2></div>
            <span className="history-count">{recentAnalyses.length} of 5</span>
          </div>
          {isLoadingHistory ? <p className="muted">Loading your scans...</p>
            : historyError ? <p className="error-message" role="alert">{historyError}</p>
              : recentAnalyses.length ? (
                <div className="history-list">
                  {recentAnalyses.map((item) => (
                    <button className="history-row" type="button" key={item.id} onClick={() => setAnalysis(item)}>
                      <span className="history-category">{formatCategory(item.category)}</span>
                      <span className="history-summary">{item.summary || 'Waste photo analysis'}</span>
                      <time>{formatDate(item.created_at)}</time>
                    </button>
                  ))}
                </div>
              ) : <p className="muted">Your completed scans will show up here.</p>}
        </section>
      </main>
      <footer className="footer"><span>CleanLoop</span><span>Start from the street.</span></footer>
    </div>
  );
}

function AnalysisResult({ analysis }) {
  const composition = Array.isArray(analysis.composition) ? analysis.composition : [];
  const hazards = Array.isArray(analysis.hazards) ? analysis.hazards.filter((hazard) => hazard !== 'none') : [];
  const actions = Array.isArray(analysis.recommended_actions) ? analysis.recommended_actions : [];

  return (
    <div className="analysis-content">
      <div className="result-heading">
        <div><p className="eyebrow">SCAN COMPLETE</p><h2>What we can see</h2></div>
        <span className="confidence-pill">{Math.round((analysis.confidence || 0) * 100)}% confidence</span>
      </div>
      <p className="analysis-summary">{analysis.summary}</p>
      <p className="volume-estimate"><strong>{analysis.volume_rice_bags}</strong> rice-bag estimate <span>about {analysis.volume_rice_bags * 40} L</span></p>

      <h3>Material estimate</h3>
      {composition.length ? (
        <ul className="composition-list">
          {composition.map((item) => (
            <li key={item.material}>
              <div className="composition-label"><span>{formatCategory(item.material)}</span><strong>{item.percent}%</strong></div>
              <span className="meter"><span style={{ width: `${item.percent}%` }} /></span>
            </li>
          ))}
        </ul>
      ) : <p className="muted">The photo was too unclear to estimate materials. Try a brighter, closer photo.</p>}

      {hazards.length > 0 && (
        <div className="hazard-notice">
          <h3>Possible hazards</h3>
          <p>{hazards.map(formatCategory).join(', ')}</p>
        </div>
      )}
      {analysis.safety_notes && <p className="safety-note">{analysis.safety_notes}</p>}
      {actions.length > 0 && (
        <div className="action-suggestions">
          <h3>Suggested next steps</h3>
          <ul>{actions.map((action) => <li key={action}>{ACTION_LABELS[action] || formatCategory(action)}</li>)}</ul>
        </div>
      )}
      <p className="disclaimer">Visual estimate only. Confirm the pile in person before making collection or safety decisions.</p>
    </div>
  );
}

function Brand() {
  return <a className="brand" href="/" aria-label="CleanLoop home"><span className="brand-symbol">C</span><span>clean<span>loop</span></span></a>;
}

function formatCategory(value = '') {
  return String(value).replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatDate(value) {
  if (!value) return '';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}

export default App;
