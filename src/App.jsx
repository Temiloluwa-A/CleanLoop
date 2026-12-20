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

const SERVICE_SEARCHES = {
  collection: 'waste collection service',
  recycling: 'recycling center',
  disposal: 'waste disposal site',
};

const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue',
  'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
  'Federal Capital Territory', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano',
  'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger',
  'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba',
  'Yobe', 'Zamfara',
];

const OSOGBO_RECYCLER = {
  name: 'Dipson Plastics and Recycling Plant Limited',
  address: 'Kilometer 2, Ring Road, West Bypass, Osogbo, Osun State',
  phone: '+234 803 366 5913',
  website: 'https://dipsonplastics.com.ng/',
};

async function getRecentAnalyses(userId) {
  const { data, error } = await supabase
    .from('analyses')
    .select('id, photo_id, created_at, category, composition, volume_rice_bags, confidence, hazards, summary, safety_notes, recommended_actions')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(5);

  if (error) throw error;
  return data || [];
}

async function getCommunityReports() {
  const { data, error } = await supabase
    .from('waste_reports')
    .select('id, reporter_id, analysis_id, category, summary, hazards, state, location_label, lat, lng, status, created_at, resolved_at, pickup_pool_enabled')
    .order('created_at', { ascending: false })
    .limit(30);

  if (error) throw error;
  const reports = data || [];
  const poolReportIds = reports
    .filter((report) => report.pickup_pool_enabled && report.status === 'open')
    .map((report) => report.id);
  if (!poolReportIds.length) return reports;

  const { data: poolSummary, error: poolError } = await supabase.rpc(
    'get_pickup_pool_summary',
    { report_ids: poolReportIds },
  );
  if (poolError) throw poolError;

  const poolByReportId = new Map(
    (poolSummary || []).map((pool) => [pool.report_id, pool]),
  );
  return reports.map((report) => {
    const pool = poolByReportId.get(report.id);
    return {
      ...report,
      pickup_member_count: Number(pool?.member_count || 0),
      is_pickup_pool_member: Boolean(pool?.joined),
    };
  });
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
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [notice, setNotice] = useState('');
  const [isAuthenticating, setIsAuthenticating] = useState(false);

  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [isFreshCameraCapture, setIsFreshCameraCapture] = useState(false);
  const [cameraStream, setCameraStream] = useState(null);
  const [cameraError, setCameraError] = useState('');
  const previewReaderRef = useRef(null);
  const cameraVideoRef = useRef(null);
  const [analysis, setAnalysis] = useState(null);
  const [recentAnalyses, setRecentAnalyses] = useState([]);
  const [historyLoadedUserId, setHistoryLoadedUserId] = useState(null);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [communityReports, setCommunityReports] = useState([]);
  const [communityReportsLoadedUserId, setCommunityReportsLoadedUserId] = useState(null);
  const [communityReportsError, setCommunityReportsError] = useState('');
  const [reportingAnalysisId, setReportingAnalysisId] = useState(null);
  const [reportSubmissionError, setReportSubmissionError] = useState('');
  const [reportSubmissionNotice, setReportSubmissionNotice] = useState('');
  const [resolvingReportId, setResolvingReportId] = useState(null);
  const [pickupPoolActionReportId, setPickupPoolActionReportId] = useState(null);
  const [serviceLocation, setServiceLocation] = useState('');
  const [serviceCoordinates, setServiceCoordinates] = useState(null);
  const [serviceType, setServiceType] = useState('collection');
  const [locationError, setLocationError] = useState('');
  const isLoadingReports = Boolean(
    session?.user?.id && communityReportsLoadedUserId !== session.user.id,
  );
  const isLoadingHistory = Boolean(session?.user?.id && historyLoadedUserId !== session.user.id);

  useEffect(() => {
    if (!supabase) return undefined;

    let active = true;
    const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
        setRecentAnalyses([]);
        setCommunityReports([]);
        setCommunityReportsLoadedUserId(null);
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
    if (!cameraStream) return undefined;
    if (cameraVideoRef.current) cameraVideoRef.current.srcObject = cameraStream;
    return () => cameraStream.getTracks().forEach((track) => track.stop());
  }, [cameraStream]);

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

  useEffect(() => {
    if (!session?.user?.id) return undefined;

    let active = true;
    getCommunityReports()
      .then((rows) => {
        if (active) {
          setCommunityReports(rows);
          setCommunityReportsError('');
          setCommunityReportsLoadedUserId(session.user.id);
        }
      })
      .catch((loadError) => {
        if (active) {
          setCommunityReportsError(loadError.message || 'Could not load community reports.');
          setCommunityReportsLoadedUserId(session.user.id);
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

  function chooseFile(nextFile, wasCapturedInApp = false) {
    setError('');
    setAnalysis(null);
    setIsFreshCameraCapture(false);
    setReportSubmissionError('');
    setReportSubmissionNotice('');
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
    setIsFreshCameraCapture(wasCapturedInApp);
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

  async function openCamera() {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera capture requires a supported browser on HTTPS or localhost.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' } },
      });
      setCameraStream(stream);
    } catch (cameraIssue) {
      setCameraError(
        cameraIssue.name === 'NotAllowedError'
          ? 'Camera access was denied. Allow camera access in your browser settings and try again.'
          : 'Could not open the camera. Check that it is connected and not being used by another app.',
      );
    }
  }

  async function captureCameraPhoto() {
    const video = cameraVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('The camera is still starting. Wait a moment and try again.');
      return;
    }

    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) {
      setCameraError('This browser could not capture the photo.');
      return;
    }

    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (!blob) {
      setCameraError('This browser could not capture the photo.');
      return;
    }

    const capturedFile = new File([blob], `cleanloop-${Date.now()}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
    chooseFile(capturedFile, true);
    setCameraStream(null);
    setCameraError('');
  }

  async function analyzePhoto(event) {
    event.preventDefault();
    if (!file || !session?.user || isAnalyzing) return;

    setError('');
    setReportSubmissionError('');
    setReportSubmissionNotice('');
    setAnalysis(null);
    setIsAnalyzing(true);

    try {
      const compressedPhoto = await compressImage(file);
      const { data, error: functionError } = await supabase.functions.invoke('analyze-photo', {
        body: compressedPhoto,
      });

      if (functionError?.name === 'FunctionsFetchError') {
        console.error('Could not reach the analyze-photo Edge Function:', functionError);
        throw new Error(
          'Could not reach the analysis service. Confirm analyze-photo is deployed to the Supabase project configured for this app, then try again.',
        );
      }
      if (functionError?.name === 'FunctionsHttpError') {
        let functionMessage = '';
        try {
          const responseBody = await functionError.context.json();
          if (typeof responseBody?.error === 'string') functionMessage = responseBody.error;
        } catch (parseError) {
          console.warn('Could not parse the analyze-photo error response:', parseError);
        }
        throw new Error(
          functionMessage || `The analysis service returned HTTP ${functionError.context.status}. Check its Supabase function logs.`,
        );
      }
      if (functionError) throw functionError;
      if (!data?.ok || !data.analysis) {
        throw new Error(data?.error || 'The analysis service returned an invalid response.');
      }

      setAnalysis({
        ...data.analysis,
        id: data.analysisId,
        photo_id: data.photoId,
        created_at: new Date().toISOString(),
        fresh_camera_capture: isFreshCameraCapture,
      });
      setFile(null);
      setIsFreshCameraCapture(false);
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

  async function submitWasteReport({
    analysis: reportedAnalysis,
    locationLabel,
    state,
    lat,
    lng,
    pickupPoolEnabled,
  }) {
    if (!session?.user?.id || !reportedAnalysis?.id || !reportedAnalysis.photo_id) {
      throw new Error('Analyze a photo before reporting it to the community.');
    }

    setReportingAnalysisId(reportedAnalysis.id);
    setReportSubmissionError('');
    setReportSubmissionNotice('');
    let reportSaved = false;
    try {
      const { error: insertError } = await supabase
        .from('waste_reports')
        .insert({
          reporter_id: session.user.id,
          analysis_id: reportedAnalysis.id,
          photo_id: reportedAnalysis.photo_id,
          category: reportedAnalysis.category,
          summary: reportedAnalysis.summary || '',
          hazards: reportedAnalysis.hazards || [],
          state,
          location_label: locationLabel,
          lat,
          lng,
          pickup_pool_enabled: pickupPoolEnabled,
        });

      if (insertError) throw insertError;
      reportSaved = true;
      setReportSubmissionNotice(pickupPoolEnabled
        ? 'Your report is live and you have joined its pickup pool. Other community members can join too.'
        : 'Your report is now visible on the community board.');
    } catch (submitError) {
      setReportSubmissionError(submitError.message || 'Could not submit this community report.');
    } finally {
      setReportingAnalysisId(null);
    }

    if (reportSaved) {
      try {
        setCommunityReports(await getCommunityReports());
        setCommunityReportsError('');
        setCommunityReportsLoadedUserId(session.user.id);
      } catch (loadError) {
        setCommunityReportsError(loadError.message || 'Your report was saved, but the community board could not refresh.');
      }
    }
  }

  async function markReportResolved(reportId) {
    setResolvingReportId(reportId);
    setCommunityReportsError('');
    try {
      const { error: updateError } = await supabase
        .from('waste_reports')
        .update({ status: 'resolved', resolved_at: new Date().toISOString() })
        .eq('id', reportId)
        .eq('reporter_id', session.user.id);

      if (updateError) throw updateError;
      setCommunityReports(await getCommunityReports());
    } catch (updateError) {
      setCommunityReportsError(updateError.message || 'Could not update the report status.');
    } finally {
      setResolvingReportId(null);
    }
  }

  async function togglePickupPool(reportId, isMember) {
    setPickupPoolActionReportId(reportId);
    setCommunityReportsError('');
    try {
      const membership = supabase.from('pickup_pool_members');
      const result = isMember
        ? await membership.delete().eq('report_id', reportId).eq('user_id', session.user.id)
        : await membership.insert({ report_id: reportId, user_id: session.user.id });

      if (result.error && result.error.code !== '23505') throw result.error;
      setCommunityReports(await getCommunityReports());
    } catch (poolError) {
      setCommunityReportsError(poolError.message || 'Could not update your pickup-pool membership.');
    } finally {
      setPickupPoolActionReportId(null);
    }
  }

  async function enablePickupPool(reportId) {
    setPickupPoolActionReportId(reportId);
    setCommunityReportsError('');
    try {
      const { error: updateError } = await supabase
        .from('waste_reports')
        .update({ pickup_pool_enabled: true })
        .eq('id', reportId)
        .eq('reporter_id', session.user.id)
        .eq('status', 'open')
        .select('id')
        .single();

      if (updateError) throw updateError;
      setCommunityReports(await getCommunityReports());
    } catch (poolError) {
      setCommunityReportsError(poolError.message || 'Could not open a pickup pool for this report.');
    } finally {
      setPickupPoolActionReportId(null);
    }
  }

  function useCurrentLocation() {
    setLocationError('');
    if (!window.isSecureContext) {
      setLocationError('GPS requires a secure HTTPS page. Enter your town or area instead.');
      return;
    }
    if (!navigator.geolocation) {
      setLocationError('Location access is not available in this browser. Enter your town or area instead.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setServiceCoordinates({ lat: coords.latitude, lng: coords.longitude });
        setServiceLocation('');
      },
      (locationIssue) => {
        setLocationError(
          locationIssue.code === 1
            ? 'Location permission was denied. Enter your town or area instead.'
            : locationIssue.code === 3
              ? 'The location request timed out. Try again or enter your town or area.'
              : 'Your device could not determine a location. Enter your town or area instead.',
        );
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }

  const locationForServiceSearch = serviceCoordinates
    ? `${serviceCoordinates.lat}, ${serviceCoordinates.lng}`
    : serviceLocation.trim();
  const mapsSearchUrl = locationForServiceSearch
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${SERVICE_SEARCHES[serviceType]} near ${locationForServiceSearch}`)}`
    : '';
  const showOsogboRecycler = /\bosogbo\b/i.test(serviceLocation);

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
            <div className="password-field">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                minLength="6"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <button
                className="password-visibility"
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                aria-controls="password"
                onClick={() => setShowPassword((isVisible) => !isVisible)}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            {authError && <p className="error-message" role="alert">{authError}</p>}
            {notice && <p className="notice-message" role="status">{notice}</p>}
            <button className="primary-button" type="submit" disabled={isAuthenticating}>
              {isAuthenticating ? 'Please wait...' : authMode === 'signup' ? 'Create account' : 'Sign in'}
            </button>
          </form>
          <button className="text-button" type="button" onClick={() => { setAuthMode(authMode === 'signup' ? 'signin' : 'signup'); setAuthError(''); setNotice(''); setShowPassword(false); }}>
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
                onChange={(event) => { chooseFile(event.target.files?.[0]); event.target.value = ''; }}
                disabled={isAnalyzing || Boolean(cameraStream)}
              />
              {previewUrl ? (
                <>
                  <img src={previewUrl} alt="Selected waste pile preview" />
                  <span className="change-photo">Tap to change photo</span>
                </>
              ) : (
                <span className="picker-prompt">
                  <span className="camera-icon" aria-hidden="true">+</span>
                  <strong>Choose a photo to analyze</strong>
                  <span>JPEG, PNG, or WebP - up to 10 MB</span>
                </span>
              )}
            </label>
            <button
              className="secondary-button fresh-camera-button"
              type="button"
              onClick={openCamera}
              disabled={isAnalyzing || Boolean(cameraStream)}
            >
              Take a fresh photo
            </button>
            {cameraStream && (
              <div className="camera-capture">
                <video ref={cameraVideoRef} autoPlay muted playsInline aria-label="Live camera preview" />
                <div className="camera-capture-actions">
                  <button className="primary-button" type="button" onClick={captureCameraPhoto}>
                    Capture photo
                  </button>
                  <button className="secondary-button" type="button" onClick={() => setCameraStream(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {cameraError && <p className="error-message" role="alert">{cameraError}</p>}
            {file && <p className="file-name">{file.name} - {(file.size / 1024 / 1024).toFixed(1)} MB</p>}
            {isFreshCameraCapture && <p className="notice-message" role="status">Captured live with your camera. Analyze this photo to make a recent community report.</p>}
            {error && <p className="error-message" role="alert">{error}</p>}
            <button className="primary-button" type="submit" disabled={!file || isAnalyzing}>
              {isAnalyzing ? <><span className="spinner" /> Analyzing photo...</> : 'Analyze this photo'}
            </button>
            <p className="privacy-note">Only accepted waste scans are stored privately with your account. Rejected photos are not saved.</p>
          </form>

          <section className="result-card" aria-live="polite" aria-label="Photo analysis">
            {analysis ? (
              <AnalysisResult
                key={analysis.id}
                analysis={analysis}
                onCreateReport={submitWasteReport}
                isSubmittingReport={reportingAnalysisId === analysis.id}
                alreadyReported={communityReports.some((report) => report.analysis_id === analysis.id)}
                reportError={reportSubmissionError}
                reportNotice={reportSubmissionNotice}
                onScrollToCommunity={() => document.querySelector('.community-section')?.scrollIntoView({ behavior: 'smooth' })}
              />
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

        <CommunityReports
          reports={communityReports}
          currentUserId={session.user.id}
          isLoading={isLoadingReports}
          error={communityReportsError}
          resolvingReportId={resolvingReportId}
          onResolve={markReportResolved}
          pickupPoolActionReportId={pickupPoolActionReportId}
          onTogglePickupPool={togglePickupPool}
          onEnablePickupPool={enablePickupPool}
        />

        <section className="provider-section" aria-labelledby="provider-title">
          <div className="section-title">
            <div>
              <p className="eyebrow">YOUR NEXT STEP</p>
              <h2 id="provider-title">Find a waste service</h2>
            </div>
          </div>
          <div className="provider-card">
            <p className="provider-copy">
              Search for collection, recycling, or disposal options near any location in Nigeria.
              Maps results are external listings, not CleanLoop-verified providers.
            </p>
            <div className="provider-controls">
              <label>
                <span>Your town, area, or nearby landmark</span>
                <input
                  type="text"
                  value={serviceLocation}
                  onChange={(event) => {
                    setServiceLocation(event.target.value);
                    setServiceCoordinates(null);
                    setLocationError('');
                  }}
                  placeholder="e.g. Ikeja, Lagos"
                />
              </label>
              <label>
                <span>Service needed</span>
                <select value={serviceType} onChange={(event) => setServiceType(event.target.value)}>
                  <option value="collection">Waste collection</option>
                  <option value="recycling">Recycling</option>
                  <option value="disposal">Disposal site</option>
                </select>
              </label>
            </div>
            <div className="provider-actions">
              <button className="secondary-button" type="button" onClick={useCurrentLocation}>
                Use my location
              </button>
              {serviceCoordinates && (
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => setServiceCoordinates(null)}
                >
                  Clear GPS location
                </button>
              )}
              <button
                className="primary-button provider-search-button"
                type="button"
                disabled={!mapsSearchUrl}
                onClick={() => window.open(mapsSearchUrl, '_blank', 'noopener,noreferrer')}
              >
                Search Google Maps
              </button>
            </div>
            {serviceCoordinates && (
              <p className="notice-message" role="status">
                Your device location is ready for this Maps search; coordinates are not shown in the location field.
              </p>
            )}
            {locationError && <p className="error-message" role="alert">{locationError}</p>}

            {showOsogboRecycler && (
              <article className="local-provider">
                <p className="eyebrow">PUBLIC OSOGBO RECYCLING CONTACT</p>
                <h3>{OSOGBO_RECYCLER.name}</h3>
                <p>{OSOGBO_RECYCLER.address}</p>
                <a href={`tel:${OSOGBO_RECYCLER.phone.replace(/[^\d+]/g, '')}`}>{OSOGBO_RECYCLER.phone}</a>
                <p className="provider-disclaimer">
                  Listed on the company website as a plastics and recycling plant. Call first to confirm
                  whether it accepts household waste or offers public drop-off; CleanLoop has not verified
                  intake, collection coverage, or current availability.
                </p>
                <a href={OSOGBO_RECYCLER.website} target="_blank" rel="noreferrer">Company website</a>
              </article>
            )}
          </div>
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

function AnalysisResult({
  analysis,
  onCreateReport,
  isSubmittingReport,
  alreadyReported,
  reportError,
  reportNotice,
  onScrollToCommunity,
}) {
  const [locationLabel, setLocationLabel] = useState('');
  const [reportState, setReportState] = useState('');
  const [coordinates, setCoordinates] = useState(null);
  const [reportLocationError, setReportLocationError] = useState('');
  const [pickupPoolEnabled, setPickupPoolEnabled] = useState(false);
  const reportFormRef = useRef(null);
  const composition = Array.isArray(analysis.composition) ? analysis.composition : [];
  const hazards = Array.isArray(analysis.hazards) ? analysis.hazards.filter((hazard) => hazard !== 'none') : [];
  const actions = Array.isArray(analysis.recommended_actions) ? analysis.recommended_actions : [];

  function useLocationForReport() {
    setReportLocationError('');
    if (!window.isSecureContext) {
      setReportLocationError('GPS requires a secure HTTPS page. Enter your street or area instead.');
      return;
    }
    if (!navigator.geolocation) {
      setReportLocationError('Location access is unavailable. Enter your street or area instead.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords: currentCoordinates }) => {
        setCoordinates({
          lat: currentCoordinates.latitude,
          lng: currentCoordinates.longitude,
        });
      },
      (locationIssue) => setReportLocationError(
        locationIssue.code === 1
          ? 'Location permission was denied. Allow it in your browser settings or enter your street or area.'
          : locationIssue.code === 3
            ? 'The location request timed out. Try again or enter your street or area.'
            : 'Your device could not determine a location. Enter your street or area instead.',
      ),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }

  function openPickupPoolFlow() {
    if (alreadyReported) {
      onScrollToCommunity();
      return;
    }
    if (!analysis.fresh_camera_capture) return;
    setPickupPoolEnabled(true);
    reportFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function submitReport(event) {
    event.preventDefault();
    onCreateReport({
      analysis,
      locationLabel: locationLabel.trim(),
      state: reportState,
      lat: coordinates?.lat ?? null,
      lng: coordinates?.lng ?? null,
      pickupPoolEnabled,
    });
  }

  return (
    <div className="analysis-content">
      <div className="result-heading">
        <div><p className="eyebrow">SCAN COMPLETE</p><h2>What we can see</h2></div>
        <span className="confidence-pill">{Math.round((analysis.confidence || 0) * 100)}% model confidence</span>
      </div>
      <p className="analysis-summary">{analysis.summary}</p>
      <p className="volume-estimate"><strong>{analysis.volume_rice_bags}</strong> rice-bag estimate <span>about {analysis.volume_rice_bags * 40} L</span></p>
      <p className="estimate-method-note">Materials are estimated by visible share of the pile. Volume is compared with an approximately 40 L rice bag; neither value is physically measured.</p>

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
          <ul>{actions.map((action) => (
            <li key={action}>
              {action === 'pool_pickup'
                ? alreadyReported
                  ? <button className="pickup-action-button" type="button" onClick={onScrollToCommunity}>View its pickup pool</button>
                  : analysis.fresh_camera_capture
                    ? <button className="pickup-action-button" type="button" onClick={openPickupPoolFlow}>Join a pickup pool</button>
                    : <span>Take a fresh camera photo and share a report to start a pickup pool.</span>
                : ACTION_LABELS[action] || formatCategory(action)}
            </li>
          ))}</ul>
        </div>
      )}
      <p className="disclaimer">Visual estimate only. Confirm the pile in person before making collection or safety decisions.</p>
      {analysis.photo_id && (
        analysis.fresh_camera_capture ? (
        <form className="report-form" ref={reportFormRef} onSubmit={submitReport}>
          <h3>Report this pile to your community</h3>
          <p>Share its readable location and waste summary. Your photo stays private; the report records when it was submitted.</p>
          <label htmlFor={`report-location-${analysis.id}`}>Street, area, community, or nearby landmark</label>
          <input
            id={`report-location-${analysis.id}`}
            value={locationLabel}
            onChange={(event) => {
              setLocationLabel(event.target.value);
              setReportLocationError('');
            }}
            placeholder="e.g. Oke-Fia, near the central market"
            minLength={2}
            maxLength={160}
            required
            disabled={isSubmittingReport || alreadyReported}
          />
          <label htmlFor={`report-state-${analysis.id}`}>State or territory</label>
          <select
            id={`report-state-${analysis.id}`}
            value={reportState}
            onChange={(event) => setReportState(event.target.value)}
            required
            disabled={isSubmittingReport || alreadyReported}
          >
            <option value="">Select a state or territory</option>
            {NIGERIAN_STATES.map((state) => <option key={state} value={state}>{state}</option>)}
          </select>
          <label className="pickup-pool-option" htmlFor={`pickup-pool-${analysis.id}`}>
            <input
              id={`pickup-pool-${analysis.id}`}
              type="checkbox"
              checked={pickupPoolEnabled}
              onChange={(event) => setPickupPoolEnabled(event.target.checked)}
              disabled={isSubmittingReport || alreadyReported}
            />
            <span>
              <strong>Start a pickup pool for this report</strong>
              <small>Other signed-in community members can join. This coordinates interest but does not book a collection provider.</small>
            </span>
          </label>
          <div className="report-actions">
            <button
              className="secondary-button"
              type="button"
              onClick={useLocationForReport}
              disabled={isSubmittingReport || alreadyReported}
            >
              {coordinates ? 'Update GPS pin' : 'Use GPS for map pin'}
            </button>
            {coordinates && (
              <button
                className="secondary-button"
                type="button"
                onClick={() => setCoordinates(null)}
                disabled={isSubmittingReport || alreadyReported}
              >
                Remove GPS pin
              </button>
            )}
            <button
              className="primary-button"
              type="submit"
              disabled={isSubmittingReport || alreadyReported || locationLabel.trim().length < 2 || !reportState}
            >
              {isSubmittingReport ? 'Sharing report...' : alreadyReported ? 'Already reported' : 'Share community report'}
            </button>
          </div>
          {coordinates && (
            <p className="notice-message" role="status">
              GPS pin attached. Add a street, area, or nearby landmark above so people can recognize the location.
            </p>
          )}
          <p className="report-privacy-note">
            Reports show the place name you enter, not raw coordinates. If you attach GPS, its precise map pin is shared with signed-in users. The photo stays private.
          </p>
          {reportLocationError && <p className="error-message" role="alert">{reportLocationError}</p>}
          {reportError && <p className="error-message" role="alert">{reportError}</p>}
          {reportNotice && <p className="notice-message" role="status">{reportNotice}</p>}
        </form>
        ) : (
          <div className="report-freshness-note">
            <h3>Want to report this pile?</h3>
            <p>This scan used an existing image. Take a fresh photo with the camera above, analyze it, then submit a community report.</p>
          </div>
        )
      )}
    </div>
  );
}

function CommunityReports({
  reports,
  currentUserId,
  isLoading,
  error,
  resolvingReportId,
  onResolve,
  pickupPoolActionReportId,
  onTogglePickupPool,
  onEnablePickupPool,
}) {
  const [areaFilter, setAreaFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const filteredReports = reports.filter((report) =>
    report.location_label.toLowerCase().includes(areaFilter.trim().toLowerCase())
    && (!stateFilter || report.state === stateFilter),
  );
  const openCount = reports.filter((report) =>
    report.status === 'open' && (!stateFilter || report.state === stateFilter),
  ).length;

  return (
    <section className="community-section" aria-labelledby="community-title">
      <div className="section-title">
        <div>
          <p className="eyebrow">FROM HOUSEHOLDS TO STREETS</p>
          <h2 id="community-title">Community waste reports</h2>
        </div>
        <span className="history-count">{openCount} open</span>
      </div>
      <div className="community-card">
        <p className="provider-copy">
          Reports are shared with signed-in CleanLoop users. The original photo remains private;
          area, AI summary, and any attached coordinates appear here. A pickup pool lets members
          coordinate interest around one report; it does not book or notify a collector.
        </p>
        <div className="report-filters">
          <label className="report-filter">
            <span>Filter by state</span>
            <select value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
              <option value="">All states and territories</option>
              {NIGERIAN_STATES.map((state) => <option key={state} value={state}>{state}</option>)}
            </select>
          </label>
          <label className="report-filter">
            <span>Filter by community or area</span>
            <input
              value={areaFilter}
              onChange={(event) => setAreaFilter(event.target.value)}
              placeholder="Search reports by location"
            />
          </label>
        </div>
        {isLoading ? <p className="muted">Loading community reports...</p>
          : error ? <p className="error-message" role="alert">{error}</p>
            : filteredReports.length ? (
              <div className="community-list">
                {filteredReports.map((report) => {
                  const mapQuery = report.lat !== null && report.lng !== null
                    ? `${report.lat},${report.lng}`
                    : `${report.location_label}, ${report.state}, Nigeria`;
                  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`;
                  const pickupUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`waste collection service near ${mapQuery}`)}`;
                  const reportHazards = Array.isArray(report.hazards)
                    ? report.hazards.filter((hazard) => hazard !== 'none')
                    : [];

                  return (
                    <article className="community-report" key={report.id}>
                      <div className="community-report-heading">
                        <div>
                          <span className="history-category">{formatCategory(report.category)}</span>
                          <h3>{report.location_label}, {report.state}</h3>
                        </div>
                        <span className={`report-status ${report.status}`}>
                          {report.status === 'resolved' ? 'Marked handled' : 'Open'}
                        </span>
                      </div>
                      <p>{report.summary || 'Waste pile reported by a community member.'}</p>
                      {reportHazards.length > 0 && (
                        <p className="report-hazards">Possible hazards: {reportHazards.map(formatCategory).join(', ')}</p>
                      )}
                      <div className="community-report-footer">
                        <time dateTime={report.created_at}>
                          Reported {formatTimestamp(report.created_at)}
                        </time>
                        <a href={mapUrl} target="_blank" rel="noreferrer">View location</a>
                        <a href={pickupUrl} target="_blank" rel="noreferrer">Find collection nearby</a>
                        {report.pickup_pool_enabled && report.status === 'open' && (
                          <div className="pickup-pool-controls">
                            <span>{report.pickup_member_count} {report.pickup_member_count === 1 ? 'person' : 'people'} in this pool</span>
                            <button
                              className="secondary-button"
                              type="button"
                              onClick={() => onTogglePickupPool(report.id, report.is_pickup_pool_member)}
                              disabled={pickupPoolActionReportId === report.id}
                            >
                              {pickupPoolActionReportId === report.id
                                ? 'Updating...'
                                : report.is_pickup_pool_member
                                  ? 'Leave pickup pool'
                                  : 'Join pickup pool'}
                            </button>
                          </div>
                        )}
                        {!report.pickup_pool_enabled
                          && report.reporter_id === currentUserId
                          && report.status === 'open' && (
                            <button
                              className="secondary-button"
                              type="button"
                              onClick={() => onEnablePickupPool(report.id)}
                              disabled={pickupPoolActionReportId === report.id}
                            >
                              {pickupPoolActionReportId === report.id ? 'Opening...' : 'Start pickup pool'}
                            </button>
                          )}
                        {report.reporter_id === currentUserId && report.status === 'open' && (
                          <button
                            className="text-button"
                            type="button"
                            onClick={() => onResolve(report.id)}
                            disabled={resolvingReportId === report.id}
                          >
                            {resolvingReportId === report.id ? 'Updating...' : 'Mark handled'}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : <p className="muted">{areaFilter ? 'No reports match that area.' : 'No reports yet. Analyze a pile and share its location to start your community board.'}</p>}
      </div>
    </section>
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

function formatTimestamp(value) {
  if (!value) return '';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export default App;
