import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { supabase } from './supabaseClient';
import { MapContainer, GeoJSON, ScaleControl } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import * as topojson from 'topojson-client';
import { ACHIEVEMENTS_LIST, calculateAchievements } from './utils/achievements.jsx';
import MapUtilities from './components/MapUtilities';
import './App.css';

// Matite: i colori della tavoletta, salvati nel database da ora in poi
const PALETTE = [
    { color: '#b5562b', name: 'Terra di Siena' },
    { color: '#5b7a3a', name: 'Verde bosco' },
    { color: '#2f6f9a', name: 'Blu mare' },
    { color: '#c9962e', name: 'Ocra' },
    { color: '#a8322d', name: 'Carminio' },
    { color: '#6b4f8a', name: 'Lavanda' },
    { color: '#2c6e6a', name: 'Petrolio' },
    { color: '#2b2620', name: 'China' }
];

// Colori delle versioni precedenti: restano nel database, li mostriamo con la matita più vicina
const OLD_COLORS = {
    '#ff5733': '#b5562b', '#ffbd33': '#c9962e', '#33ff57': '#5b7a3a', '#335bff': '#2f6f9a',
    '#8e33ff': '#6b4f8a', '#ff33a8': '#a8322d', '#2ecc71': '#2c6e6a', '#34495e': '#2b2620',
    '#ff4f9a': '#a8322d', '#ffd23f': '#c9962e', '#3fd7a0': '#2c6e6a', '#3d63ff': '#2f6f9a',
    '#ff7a2f': '#b5562b', '#9b6bff': '#6b4f8a', '#e2412f': '#a8322d', '#1b1b19': '#2b2620'
};
const showColor = (c) => (c && OLD_COLORS[c.toLowerCase()]) || c || PALETTE[0].color;

const getComuneId = (feature) => feature.properties.com_istat_code || feature.properties.pro_com_t || feature.properties.name;
const fmt = (n) => n.toLocaleString('it-IT');
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

// Stili della mappa
const BASE_STYLE = { fillColor: '#fbf8f0', fillOpacity: 1, color: '#2b2620', opacity: 0.18, weight: 0.35 };
const styleFor = (visit, highlighted) => ({
    ...BASE_STYLE,
    ...(visit ? { fillColor: showColor(visit.color), fillOpacity: 0.88, opacity: 0.35, weight: 0.4 } : {}),
    ...(highlighted ? { color: '#2b2620', opacity: 1, weight: 2.2 } : {})
});

// Finestra modale: definita fuori da App così i campi al suo interno non perdono il focus
function Overlay({ onClose, children, wide }) {
    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    return (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div className={`sheet ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">{children}</div>
        </div>
    );
}

function App() {
    // --- CONDIVISIONE ---
    const [isReadOnly, setIsReadOnly] = useState(false);
    const [sharedUsername, setSharedUsername] = useState(null);

    // --- STATO GENERALE ---
    const [session, setSession] = useState(null);
    const [geoData, setGeoData] = useState(null);
    const [mapError, setMapError] = useState(false);
    const [lines, setLines] = useState(null);        // confini regionali e costa, ripassati a inchiostro
    const [postcardBusy, setPostcardBusy] = useState(false);
    const [visited, setVisited] = useState({});
    const [selectedColor, setSelectedColor] = useState(PALETTE[0].color);

    // --- CLASSIFICA E OBIETTIVI ---
    const [leaderboard, setLeaderboard] = useState([]);
    const [achievementsModal, setAchievementsModal] = useState(false);
    const [unlockedAchievements, setUnlockedAchievements] = useState([]);
    const [notification, setNotification] = useState(null);
    const isSilenced = useRef(true);

    // Per 2,5 secondi dopo login/logout non mostriamo notifiche di obiettivi "vecchi"
    useEffect(() => {
        isSilenced.current = true;
        const timer = setTimeout(() => { isSilenced.current = false; }, 2500);
        return () => clearTimeout(timer);
    }, [session]);

    // --- UI ---
    const [isMobilePanelOpen, setIsMobilePanelOpen] = useState(false);
    const [statsModal, setStatsModal] = useState(false);
    const [statsType, setStatsType] = useState('region');
    const [infoModal, setInfoModal] = useState(false);
    const [modal, setModal] = useState({ isOpen: false, type: null, feature: null });
    const [visitDate, setVisitDate] = useState('');
    const [useDate, setUseDate] = useState(false);

    // --- RICERCA E MAPPA ---
    const [searchText, setSearchText] = useState('');
    const [mapCenter, setMapCenter] = useState(null);
    const [highlightedId, setHighlightedId] = useState(null);

    // --- AUTH ---
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [username, setUsername] = useState('');
    const [isLoginMode, setIsLoginMode] = useState(true);
    const [isResetMode, setIsResetMode] = useState(false);     // "password dimenticata": chiede solo l'email
    const [recovery, setRecovery] = useState(false);           // arrivati dal link dell'email: nuova password
    const [newPassword, setNewPassword] = useState('');
    const [newPassword2, setNewPassword2] = useState('');
    const [recoveryMsg, setRecoveryMsg] = useState(null);
    const [loading, setLoading] = useState(false);
    const [authMessage, setAuthMessage] = useState(null);
    const [authError, setAuthError] = useState(false);

    // --- REFS (servono ai gestori della mappa, che non vengono ricreati) ---
    const visitedRef = useRef({});
    const colorRef = useRef(selectedColor);
    const highlightRef = useRef(null);
    const sessionRef = useRef(null);
    const readOnlyRef = useRef(false);
    const layersById = useRef(new Map());
    const prevVisited = useRef({});
    useEffect(() => { colorRef.current = selectedColor; }, [selectedColor]);
    useEffect(() => { sessionRef.current = session; }, [session]);
    useEffect(() => { readOnlyRef.current = isReadOnly; }, [isReadOnly]);

    // --- CALCOLI ---
    const totalComuni = geoData ? geoData.features.length : 7896;
    const visitedCount = Object.keys(visited).length;
    const progress = totalComuni > 0 ? (visitedCount / totalComuni) * 100 : 0;

    const notify = (n, ms = 4000) => { setNotification(n); setTimeout(() => setNotification(null), ms); };

    // --- OBIETTIVI ---
    useEffect(() => {
        const calculated = calculateAchievements(visited, geoData);
        if (!isSilenced.current && calculated.length > unlockedAchievements.length) {
            const newId = calculated.find(id => !unlockedAchievements.includes(id));
            const badge = ACHIEVEMENTS_LIST.find(a => a.id === newId);
            if (badge) notify({ kind: 'badge', ...badge });
        }
        setUnlockedAchievements(calculated);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visited, geoData]);

    // --- RICOLORA SOLO I COMUNI CAMBIATI (prima si ridisegnavano tutti i 7.896) ---
    useEffect(() => {
        visitedRef.current = visited;
        const before = prevVisited.current;
        const changed = new Set([...Object.keys(before), ...Object.keys(visited)]);
        changed.forEach(id => {
            if (before[id]?.color === visited[id]?.color && !!before[id] === !!visited[id]) return;
            layersById.current.get(id)?.setStyle(styleFor(visited[id], id === highlightRef.current));
        });
        prevVisited.current = visited;
    }, [visited, geoData]);

    useEffect(() => {
        const old = highlightRef.current;
        highlightRef.current = highlightedId;
        if (old) layersById.current.get(old)?.setStyle(styleFor(visitedRef.current[old], false));
        if (highlightedId) {
            const layer = layersById.current.get(highlightedId);
            layer?.setStyle(styleFor(visitedRef.current[highlightedId], true));
            layer?.bringToFront();
        }
    }, [highlightedId]);

    // --- AVVIO, AUTH E CONDIVISIONE ---
    useEffect(() => {
        fetchLeaderboard();
        const params = new URLSearchParams(window.location.search);
        const sharedUserId = params.get('u');
        let authListener = null;

        if (sharedUserId) {
            setIsReadOnly(true);
            setSharedUsername(params.get('n') || 'Un viaggiatore');
            fetchVisitedPlaces(sharedUserId);
        } else {
            supabase.auth.getSession().then(({ data: { session } }) => {
                setSession(session);
                if (session) fetchVisitedPlaces(session.user.id);
            });
            const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
                if (event === 'PASSWORD_RECOVERY') setRecovery(true);
                setSession(session);
                if (session) fetchVisitedPlaces(session.user.id);
                else setVisited({});
            });
            authListener = subscription;
        }
        return () => { if (authListener) authListener.unsubscribe(); };
    }, []);

    const fetchLeaderboard = async () => {
        try {
            const { data, error } = await supabase.rpc('get_leaderboard');
            if (!error && data) setLeaderboard(data);
        } catch (err) {
            console.error('Errore classifica:', err);
        }
    };

    const fetchVisitedPlaces = async (userId) => {
        const { data, error } = await supabase.from('visited_places').select('*').eq('user_id', userId);
        if (error) { console.error('Errore caricamento:', error); return; }
        const map = {};
        (data || []).forEach(item => { map[item.comune_id] = { color: item.color, date: item.visit_date }; });
        setVisited(map);
    };

    // --- CARICAMENTO CONFINI ---
    useEffect(() => {
        // Confini ISTAT (elaborazione Openpolis) salvati nel progetto; se mancano, li prende dalla fonte originale
        const local = `${import.meta.env.BASE_URL}data/comuni.topo.json`;
        const remote = 'https://raw.githubusercontent.com/openpolis/geojson-italy/master/topojson/limits_IT_municipalities.topo.json';
        const get = (url) => fetch(url).then(res => { if (!res.ok) throw new Error(res.status); return res.json(); });
        get(local).catch(() => get(remote))
            .then(data => {
                const obj = data.objects[Object.keys(data.objects)[0]];
                const comuni = topojson.feature(data, obj);
                comuni.features.forEach(f => { f.properties.c = centroidOf(f.geometry); });
                comuni.features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));
                setLines({
                    regions: topojson.mesh(data, obj, (a, b) => a !== b && a.properties.reg_name !== b.properties.reg_name),
                    coast: topojson.mesh(data, obj, (a, b) => a === b)
                });
                setGeoData(comuni);
            })
            .catch(() => setMapError(true));
    }, []);

    // --- AUTH ---
    const appUrl = window.location.origin.includes('localhost') ? 'http://localhost:5173/mappa-italia/' : 'https://cosimode.github.io/mappa-italia/';

    // Password dimenticata: Supabase manda un'email con un link che riporta qui
    const handleReset = async (e) => {
        e.preventDefault();
        setLoading(true); setAuthMessage(null); setAuthError(false);
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: appUrl });
        setLoading(false);
        // Stesso messaggio in ogni caso, per non rivelare quali email sono registrate
        if (error && error.status === 429) { setAuthError(true); setAuthMessage('Troppe richieste ravvicinate. Riprova tra qualche minuto.'); return; }
        setAuthMessage("Se l'email è registrata, ti ho mandato un link per scegliere una nuova password. Controlla anche lo spam.");
    };

    const handleNewPassword = async (e) => {
        e.preventDefault();
        setRecoveryMsg(null);
        if (newPassword.length < 8 || !/[a-zA-Z]/.test(newPassword) || !/\d/.test(newPassword)) {
            setRecoveryMsg({ bad: true, text: 'Almeno 8 caratteri, con una lettera e un numero.' }); return;
        }
        if (newPassword !== newPassword2) { setRecoveryMsg({ bad: true, text: 'Le due password non coincidono.' }); return; }
        setLoading(true);
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        setLoading(false);
        if (error) { setRecoveryMsg({ bad: true, text: error.message }); return; }
        setRecovery(false); setNewPassword(''); setNewPassword2('');
        window.history.replaceState(null, '', window.location.pathname);
        notify({ kind: 'system', title: 'Password aggiornata', desc: 'Da ora accedi con quella nuova.' }, 3500);
    };

    const handleAuth = async (e) => {
        e.preventDefault();
        setLoading(true); setAuthMessage(null); setAuthError(false);
        try {
            if (isLoginMode) {
                const { error } = await supabase.auth.signInWithPassword({ email, password });
                if (error) throw error;
            } else {
                if (!username) throw new Error('Scegli un nome utente.');
                const { data, error } = await supabase.auth.signUp({
                    email, password,
                    options: {
                        emailRedirectTo: appUrl,
                        data: { username }
                    }
                });
                if (error) throw error;
                if (!data.session) setAuthMessage("Ti ho mandato un'email: conferma l'account e poi accedi.");
            }
        } catch (error) {
            setAuthMessage(error.message); setAuthError(true);
        } finally {
            setLoading(false);
        }
    };

    const handleDeleteAccount = async () => {
        if (!window.confirm('Vuoi davvero eliminare il tuo account? La tua mappa verrà cancellata per sempre.')) return;
        setLoading(true);
        const { error } = await supabase.rpc('delete_own_account');
        if (error) alert('Errore eliminazione: ' + error.message);
        else { await supabase.auth.signOut(); setSession(null); }
        setLoading(false);
    };

    const handleLogout = async () => await supabase.auth.signOut();

    // --- GPS ---
    const handleGPS = () => {
        if (!navigator.geolocation) { alert('Il tuo browser non supporta la posizione.'); return; }
        if (!geoData) return;
        setLoading(true);
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
                const found = geoData.features.find(f => isPointInFeature(coords.latitude, coords.longitude, f));
                setLoading(false);
                if (found) { handleMapClick(found); setMapCenter(L.geoJSON(found).getBounds().getCenter()); }
                else alert('Non trovo il comune in cui ti trovi. Riprova tra poco.');
            },
            (error) => {
                setLoading(false);
                const msg = { 1: 'Permesso per la posizione negato.', 2: 'Segnale assente: sei al chiuso?', 3: 'Tempo scaduto per la posizione.' };
                alert(msg[error.code] || 'Errore di posizione.');
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
    };

    // --- STATISTICHE PER REGIONE / PROVINCIA ---
    const stats = useMemo(() => {
        if (!geoData) return [];
        const prop = statsType === 'region' ? 'reg_name' : 'prov_name';
        const acc = {};
        geoData.features.forEach(f => {
            const k = f.properties[prop];
            acc[k] = acc[k] || { name: k, total: 0, visited: 0 };
            acc[k].total++;
            if (visited[getComuneId(f)]) acc[k].visited++;
        });
        let rows = Object.values(acc).map(r => ({ ...r, pct: (r.visited / r.total) * 100 }));
        if (statsType === 'province') rows = rows.filter(r => r.visited > 0);
        return rows.sort((a, b) => b.pct - a.pct || a.name.localeCompare(b.name));
    }, [geoData, visited, statsType]);

    // --- LA TUA ITALIA IN NUMERI (non dipende dalle date, quindi regge anche gli inserimenti in blocco) ---
    const insights = useMemo(() => {
        if (!geoData) return null;
        const regs = new Set(), provs = new Set(), allProvs = new Set(), regCount = {};
        let n = null, s = null, e = null, w = null;
        geoData.features.forEach(f => {
            const p = f.properties;
            allProvs.add(p.prov_name);
            regCount[p.reg_name] = regCount[p.reg_name] || [0, 0];
            regCount[p.reg_name][1]++;
            if (!visited[getComuneId(f)]) return;
            regs.add(p.reg_name); provs.add(p.prov_name); regCount[p.reg_name][0]++;
            const [lat, lng] = p.c;
            if (!n || lat > n.properties.c[0]) n = f;
            if (!s || lat < s.properties.c[0]) s = f;
            if (!e || lng > e.properties.c[1]) e = f;
            if (!w || lng < w.properties.c[1]) w = f;
        });
        const best = Object.entries(regCount).filter(([, v]) => v[0] > 0).sort((a, b) => b[1][0] / b[1][1] - a[1][0] / a[1][1])[0];
        return {
            regions: regs.size, provinces: provs.size, totalProvinces: allProvs.size,
            north: n, south: s, east: e, west: w,
            span: n && s ? Math.round(km(n.properties.c, s.properties.c)) : 0,
            best: best ? { name: best[0], pct: (best[1][0] / best[1][1]) * 100 } : null
        };
    }, [geoData, visited]);

    // --- CARTOLINA DA CONDIVIDERE ---
    const makePostcard = async () => {
        if (!geoData || !lines) return;
        setPostcardBusy(true);
        try {
            const name = isReadOnly ? sharedUsername : userName;
            const blob = await drawPostcard({ geoData, lines, visited, name, insights, total: totalComuni });
            const file = new File([blob], 'tracce-cartolina.png', { type: 'image/png' });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: 'La mia Italia su Tracce', text: `Ho visitato ${visitedCount} comuni italiani. Colora i tuoi su cosimode.github.io/mappa-italia` });
            } else {
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob); a.download = 'tracce-cartolina.png'; a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                notify({ kind: 'system', title: 'Cartolina pronta', desc: 'Ho scaricato l\'immagine: pubblicala dove vuoi.' }, 3500);
            }
        } catch (err) {
            if (err?.name !== 'AbortError') notify({ kind: 'system', title: 'Cartolina non riuscita', desc: 'Riprova tra un attimo.' }, 3500);
        } finally {
            setPostcardBusy(false);
        }
    };

    // --- CLIC SULLA MAPPA ---
    const handleMapClick = (feature) => {
        const id = getComuneId(feature);
        const existing = visitedRef.current[id];
        if (readOnlyRef.current) {
            if (existing) setModal({ isOpen: true, type: 'INFO', feature });
            return;
        }
        if (!sessionRef.current) { setIsMobilePanelOpen(true); return; }
        setVisitDate(''); setUseDate(false);
        setModal({ isOpen: true, type: existing ? 'INFO' : 'ADD', feature });
    };
    const clickRef = useRef(handleMapClick);
    clickRef.current = handleMapClick;

    const confirmAdd = async () => {
        const feature = modal.feature;
        const id = getComuneId(feature);
        const color = colorRef.current;
        const date = useDate ? visitDate : null;
        setVisited(prev => ({ ...prev, [id]: { color, date } }));
        closeModal();
        await supabase.from('visited_places').upsert(
            [{ user_id: session.user.id, comune_id: id, comune_name: feature.properties.name, color, visit_date: date }],
            { onConflict: 'user_id, comune_id' }
        );
        setTimeout(fetchLeaderboard, 1000);
    };

    const confirmDelete = async () => {
        const id = getComuneId(modal.feature);
        setVisited(prev => { const s = { ...prev }; delete s[id]; return s; });
        closeModal();
        await supabase.from('visited_places').delete().eq('user_id', session.user.id).eq('comune_id', id);
        setTimeout(fetchLeaderboard, 1000);
    };

    const closeModal = () => setModal({ isOpen: false, type: null, feature: null });

    // --- RICERCA ---
    const searchResults = useMemo(() => {
        if (!geoData || searchText.length < 2) return [];
        const q = searchText.toLowerCase();
        return geoData.features.filter(f => f.properties.name.toLowerCase().includes(q)).slice(0, 6);
    }, [searchText, geoData]);

    const handleSelectComune = (feature) => {
        setMapCenter(L.geoJSON(feature).getBounds().getCenter());
        setHighlightedId(getComuneId(feature));
        setSearchText('');
        setIsMobilePanelOpen(false);
    };

    // --- GESTORI MAPPA STABILI: lo stile viene calcolato una volta, poi si aggiorna solo ciò che cambia ---
    const initialStyle = useCallback((feature) => {
        const id = getComuneId(feature);
        return styleFor(visitedRef.current[id], id === highlightRef.current);
    }, []);

    const onEachFeature = useCallback((feature, layer) => {
        layersById.current.set(getComuneId(feature), layer);
        if (window.innerWidth > 768) layer.bindTooltip(feature.properties.name, { sticky: true, direction: 'top', className: 'ink-tooltip', offset: [0, -8] });
        layer.on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            if (highlightRef.current) setHighlightedId(null);
            clickRef.current(feature);
        });
    }, []);

    const shareMap = () => {
        const url = `${window.location.origin}${window.location.pathname}?u=${session.user.id}&n=${encodeURIComponent(session.user.user_metadata.username || 'Utente')}`;
        navigator.clipboard.writeText(url)
            .then(() => notify({ kind: 'system', title: 'Link copiato', desc: 'Incollalo dove vuoi per mostrare la tua mappa.' }, 3000))
            .catch(() => notify({ kind: 'system', title: 'Copia non riuscita', desc: url }, 6000));
    };

    const userName = session ? (session.user.user_metadata.username || session.user.email.split('@')[0]) : null;
    const modalVisit = modal.feature ? visited[getComuneId(modal.feature)] : null;

    // --- PEZZI DI INTERFACCIA ---
    const renderLeaderboard = () => (
        <div className="registro">
            <h3 className="sc">Registro dei viaggiatori</h3>
            <ol>
                {leaderboard.length > 0 ? leaderboard.map((u, i) => (
                    <li key={u.user_id || i} className={session && u.user_id === session.user.id ? 'me-row' : ''}>
                        <a href={`${window.location.pathname}?u=${u.user_id}&n=${encodeURIComponent(u.username)}`} title={`Guarda la mappa di ${u.username}`}>
                            <span className="rank">{ROMAN[i] || i + 1}.</span>
                            <span className="who">{u.username}</span>
                            <span className="dots" aria-hidden="true" />
                            <span className="score">{fmt(u.score)}</span>
                        </a>
                    </li>
                )) : <li className="empty">Ancora nessun viaggiatore.</li>}
            </ol>
            <p className="hint">Tocca un nome per aprire la sua carta.</p>
        </div>
    );

    const renderAchievements = () => (
        <>
            <div className="sheet-title">
                <h2>Passaporto</h2>
                <span className="label">{unlockedAchievements.length} / {ACHIEVEMENTS_LIST.length} timbri</span>
            </div>
            <div className="stamps">
                {ACHIEVEMENTS_LIST.map((a, i) => {
                    const on = unlockedAchievements.includes(a.id);
                    return (
                        <div key={a.id} className={`stamp ${on ? 'on' : ''}`} style={{ '--r': `${((i * 37) % 13) - 6}deg` }}>
                            <div className="stamp-ring">{a.icon}</div>
                            <h4>{a.title}</h4>
                            {!on && <span className="label">Da sbloccare</span>}
                            <p>{a.desc}</p>
                        </div>
                    );
                })}
            </div>
        </>
    );

    const owner = isReadOnly ? sharedUsername : userName;

    return (
        <div className="app">
            <div className="frame">
                {/* CARTA */}
                <div className="map-wrap">
                    <MapContainer center={[42.0, 12.5]} zoom={6} minZoom={5} zoomControl={false} preferCanvas={true} style={{ height: '100%', width: '100%' }} attributionControl={false}>
                        <MapUtilities centerTo={mapCenter} />
                        <ScaleControl position="bottomleft" imperial={false} maxWidth={160} />
                        {geoData && <GeoJSON data={geoData} style={initialStyle} onEachFeature={onEachFeature} />}
                        {lines && <GeoJSON data={lines.coast} interactive={false} style={{ color: '#2f6f9a', weight: 1.8, opacity: 1 }} />}
                        {lines && <GeoJSON data={lines.regions} interactive={false} style={{ color: '#2b2620', weight: 0.9, opacity: 0.9, dashArray: '6 3 1.5 3' }} />}
                    </MapContainer>
                    <div className="north" aria-hidden="true">
                        <svg width="20" height="36" viewBox="0 0 22 40"><path d="M11 2 L19 36 L11 29 L3 36 Z" fill="#2b2620" /><path d="M11 2 L11 29 L3 36 Z" fill="#fbf8f0" stroke="#2b2620" strokeWidth="1" /></svg>
                        <span>N</span>
                    </div>
                    <span className="coords" aria-hidden="true">47°N · 6°E</span>
                </div>

                {/* CARTIGLIO */}
                <section className={`cartiglio ${isMobilePanelOpen ? 'open' : ''}`}>
                    <header className="c-head" onClick={() => setIsMobilePanelOpen(!isMobilePanelOpen)}>
                        <p className="label">Foglio personale · scala variabile</p>
                        <h1>TRACCE</h1>
                        <p className="sub desk">{owner ? `Carta dei comuni visitati da ${owner}` : 'Carta dei comuni che hai visitato'}</p>
                        <p className="sub mob">{isMobilePanelOpen ? 'Chiudi il foglio' : `${fmt(visitedCount)} comuni · tocca per aprire`}</p>
                        <span className={`chev ${isMobilePanelOpen ? 'up' : ''}`} aria-hidden="true" />
                    </header>

                    <div className="c-body">
                        {isReadOnly && (
                            <div className="shared">
                                <span>Stai guardando la carta di <b>{sharedUsername}</b>.</span>
                                <a className="btn small" href={window.location.pathname}>Crea la tua</a>
                            </div>
                        )}

                        {/* CONTATORE */}
                        <div className="counter">
                            <span className="count">{fmt(visitedCount)}</span>
                            <span className="count-txt">comuni rilevati<br /><i>su {fmt(totalComuni)} del territorio · {progress.toFixed(2).replace('.', ',')}%</i></span>
                        </div>

                        {session && !isReadOnly && (
                            <div className="me">
                                <span>Rilevatore: <b>{userName}</b></span>
                                <span className="me-actions">
                                    <button className="link" onClick={handleLogout}>Esci</button>
                                    <button className="link danger" onClick={handleDeleteAccount}>Elimina account</button>
                                </span>
                            </div>
                        )}

                        {/* ACCESSO */}
                        {!session && !isReadOnly && (
                            <div className="auth">
                                <div className="tabs">
                                    <button className={isLoginMode ? 'on' : ''} onClick={() => { setIsLoginMode(true); setIsResetMode(false); setAuthMessage(null); }}>Accedi</button>
                                    <button className={!isLoginMode ? 'on' : ''} onClick={() => { setIsLoginMode(false); setIsResetMode(false); setAuthMessage(null); }}>Registrati</button>
                                </div>
                                {isResetMode ? (
                                    <form onSubmit={handleReset}>
                                        <p className="note">Scrivi l'email dell'account: ti mando un link per scegliere una nuova password.</p>
                                        <input className="field" type="email" placeholder="Email" aria-label="Email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" />
                                        <button type="submit" disabled={loading} className="btn solid wide">{loading ? 'Un attimo…' : 'Mandami il link'}</button>
                                        <button type="button" className="link" onClick={() => { setIsResetMode(false); setAuthMessage(null); }}>Torna all'accesso</button>
                                    </form>
                                ) : (
                                <form onSubmit={handleAuth}>
                                    {!isLoginMode && <input className="field" type="text" placeholder="Nome utente" aria-label="Nome utente" value={username} onChange={e => setUsername(e.target.value)} required />}
                                    <input className="field" type="email" placeholder="Email" aria-label="Email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" />
                                    <input className="field" type="password" placeholder="Password" aria-label="Password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete={isLoginMode ? 'current-password' : 'new-password'} />
                                    {!isLoginMode && <p className="note">Almeno 8 caratteri, con una lettera e un numero.</p>}
                                    <button type="submit" disabled={loading} className="btn solid wide">{loading ? 'Un attimo…' : (isLoginMode ? 'Entra' : 'Crea account')}</button>
                                    {isLoginMode && <button type="button" className="link" onClick={() => { setIsResetMode(true); setAuthMessage(null); }}>Password dimenticata?</button>}
                                </form>
                                )}
                                {authMessage && <div className={`msg ${authError ? 'bad' : 'ok'}`}>{authMessage}</div>}
                            </div>
                        )}

                        {/* RICERCA */}
                        <div className="group">
                            <label className="sc" htmlFor="cerca">Cerca un comune</label>
                            <input id="cerca" className="field line" type="search" placeholder="es. Roma" value={searchText} onChange={e => setSearchText(e.target.value)} />
                            {searchResults.length > 0 && (
                                <ul className="results">
                                    {searchResults.map(f => (
                                        <li key={getComuneId(f)}><button onClick={() => handleSelectComune(f)}>{f.properties.name}<span>{f.properties.prov_name}</span></button></li>
                                    ))}
                                </ul>
                            )}
                            {!isReadOnly && (
                                <button onClick={handleGPS} className="btn wide" disabled={loading || !geoData}>
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2" fill="currentColor" /><path d="M12 1v3M12 20v3M1 12h3M20 12h3" /></svg>
                                    {loading ? 'Cerco dove sei…' : 'Segna dove sono ora'}
                                </button>
                            )}
                        </div>

                        {/* LEGENDA E MATITE */}
                        <div className="group">
                            <h3 className="sc">Legenda</h3>
                            <div className="legend">
                                <span className="sw" style={{ background: selectedColor }} /><span>Comune visitato</span>
                                <svg width="44" height="6" aria-hidden="true"><line x1="0" y1="3" x2="44" y2="3" stroke="#2b2620" strokeWidth="1.4" strokeDasharray="6 2 1.5 2" /></svg><span>Confine regionale</span>
                                <svg width="44" height="6" aria-hidden="true"><line x1="0" y1="3" x2="44" y2="3" stroke="#2f6f9a" strokeWidth="2.2" /></svg><span>Linea di costa</span>
                            </div>
                            {!isReadOnly && (
                                <div className="pencils" role="group" aria-label="Colore della matita">
                                    {PALETTE.map(p => (
                                        <button key={p.color} className={`pencil ${selectedColor === p.color ? 'on' : ''}`} style={{ '--c': p.color }} onClick={() => setSelectedColor(p.color)} aria-label={p.name} aria-pressed={selectedColor === p.color} title={p.name} />
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* AZIONI */}
                        {session && !isReadOnly && (
                            <div className="actions">
                                <button onClick={() => setStatsModal(true)} className="btn solid">Statistiche</button>
                                <button onClick={() => setAchievementsModal(true)} className="btn">Passaporto · {unlockedAchievements.length}</button>
                                <button onClick={makePostcard} className="btn" disabled={postcardBusy || !visitedCount}>{postcardBusy ? 'Disegno…' : 'Cartolina'}</button>
                                <button onClick={shareMap} className="btn">Copia il link</button>
                            </div>
                        )}

                        {renderLeaderboard()}

                        <footer className="foot">
                            <p>
                                <button className="link" onClick={() => setInfoModal(true)}>Cosa vale come visita?</button>
                                <a href="https://ko-fi.com/depas" target="_blank" rel="noopener noreferrer">Offrimi un caffè</a>
                                <a href="https://github.com/cosimode" target="_blank" rel="noreferrer">GitHub</a>
                            </p>
                            <p className="tiny">Tracce · di Cosimo De Pasquale · confini © ISTAT, elaborazione Openpolis (CC BY 4.0)</p>
                        </footer>
                    </div>
                </section>
            </div>

            {!geoData && (
                <div className="loader">
                    <p className="label">Foglio personale · in preparazione</p>
                    <div className="loader-word">TRACCE</div>
                    <p className="sub">{mapError ? 'Non riesco a scaricare i confini. Ricarica la pagina.' : `Traccio ${fmt(7896)} comuni…`}</p>
                    {!mapError && <div className="loader-bar"><i /></div>}
                </div>
            )}

            {/* COMUNE: AGGIUNGI O DETTAGLIO */}
            {modal.isOpen && modal.feature && (
                <Overlay onClose={closeModal}>
                    <p className="label">{modal.feature.properties.prov_name} · {modal.feature.properties.reg_name}</p>
                    <h2 className="place">{modal.feature.properties.name}</h2>
                    {modal.type === 'ADD' ? (
                        <>
                            <label className="check"><input type="checkbox" checked={useDate} onChange={e => setUseDate(e.target.checked)} /> Aggiungi la data della visita</label>
                            {useDate && <input type="date" className="field" value={visitDate} onChange={e => setVisitDate(e.target.value)} />}
                            <div className="sheet-actions">
                                <button className="btn" onClick={closeModal}>Annulla</button>
                                <button className="btn solid" onClick={confirmAdd}><i className="dot" style={{ background: selectedColor }} />Segna come visitato</button>
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="visit">
                                <i className="dot big" style={{ background: showColor(modalVisit?.color) }} />
                                <div>
                                    <b>Visitato</b>
                                    {modalVisit?.date && <span className="label">{new Date(modalVisit.date + 'T12:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })}</span>}
                                </div>
                            </div>
                            <div className="sheet-actions">
                                <button className="btn" onClick={closeModal}>Chiudi</button>
                                {!isReadOnly && <button className="btn danger" onClick={confirmDelete}>Togli dalla mappa</button>}
                            </div>
                        </>
                    )}
                </Overlay>
            )}

            {/* STATISTICHE */}
            {statsModal && (
                <Overlay onClose={() => setStatsModal(false)} wide>
                    <div className="sheet-title">
                        <h2>Statistiche</h2>
                        <div className="tabs small">
                            <button className={statsType === 'region' ? 'on' : ''} onClick={() => setStatsType('region')}>Regioni</button>
                            <button className={statsType === 'province' ? 'on' : ''} onClick={() => setStatsType('province')}>Province</button>
                        </div>
                    </div>
                    {insights?.north && insights.best && (
                        <div className="tiles">
                            <div><b>{insights.regions}<small>/20</small></b><span>regioni toccate</span></div>
                            <div><b>{insights.provinces}<small>/{insights.totalProvinces}</small></b><span>province toccate</span></div>
                            <div><b>{fmt(insights.span)}<small> km</small></b><span>da {insights.north.properties.name} a {insights.south.properties.name}</span></div>
                            <div><b>{insights.best.pct < 10 ? insights.best.pct.toFixed(1).replace('.', ',') : Math.round(insights.best.pct)}<small>%</small></b><span>{insights.best.name}, la regione che conosci meglio</span></div>
                        </div>
                    )}
                    {insights?.north && insights.best && (
                        <p className="label extremes">Punti estremi · nord {insights.north.properties.name} · sud {insights.south.properties.name} · ovest {insights.west.properties.name} · est {insights.east.properties.name}</p>
                    )}
                    <ul className="rows">
                        {stats.length === 0 && <li className="empty">Colora un comune per vedere le tue statistiche.</li>}
                        {stats.map(r => (
                            <li key={r.name}>
                                <span className="r-name">{r.name}</span>
                                <span className="r-bar"><i style={{ width: `${Math.max(r.pct, r.visited ? 1.5 : 0)}%` }} /></span>
                                <span className="r-num">{r.visited}/{r.total}</span>
                            </li>
                        ))}
                    </ul>
                    <div className="sheet-actions"><button className="btn solid" onClick={() => setStatsModal(false)}>Chiudi</button></div>
                </Overlay>
            )}

            {achievementsModal && (
                <Overlay onClose={() => setAchievementsModal(false)} wide>
                    {renderAchievements()}
                    <div className="sheet-actions"><button className="btn solid" onClick={() => setAchievementsModal(false)}>Chiudi</button></div>
                </Overlay>
            )}

            {recovery && (
                <Overlay onClose={() => setRecovery(false)}>
                    <p className="label">Recupero dell'account</p>
                    <h2 className="place small">Scegli una nuova password</h2>
                    <form onSubmit={handleNewPassword} className="auth">
                        <input className="field" type="password" placeholder="Nuova password" aria-label="Nuova password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required autoComplete="new-password" autoFocus />
                        <input className="field" type="password" placeholder="Ripeti la password" aria-label="Ripeti la password" value={newPassword2} onChange={e => setNewPassword2(e.target.value)} required autoComplete="new-password" />
                        <p className="note">Almeno 8 caratteri, con una lettera e un numero.</p>
                        {recoveryMsg && <div className={`msg ${recoveryMsg.bad ? 'bad' : 'ok'}`}>{recoveryMsg.text}</div>}
                        <div className="sheet-actions">
                            <button type="button" className="btn" onClick={() => setRecovery(false)}>Più tardi</button>
                            <button type="submit" className="btn solid" disabled={loading}>{loading ? 'Salvo…' : 'Salva la password'}</button>
                        </div>
                    </form>
                </Overlay>
            )}

            {infoModal && (
                <Overlay onClose={() => setInfoModal(false)}>
                    <h2 className="place small">Cosa vale come visita</h2>
                    <p>Per tenere la mappa onesta seguiamo le regole dei grandi viaggiatori (ispirate a <a href="https://nomadmania.com/minimal-visit/" target="_blank" rel="noreferrer">NomadMania</a>).</p>
                    <div className="rule yes">
                        <b>Conta se</b>
                        <ul><li>sei sceso e hai fatto qualcosa: un caffè al bar, un giro in piazza, una passeggiata;</li><li>hai visitato un museo, un monumento o un negozio del posto.</li></ul>
                    </div>
                    <div className="rule no">
                        <b>Non conta se</b>
                        <ul><li>ci sei solo passato in auto, treno o bus;</li><li>l'hai attraversato in autostrada o in tangenziale;</li><li>hai fatto scalo in aeroporto senza uscire.</li></ul>
                    </div>
                    <div className="sheet-actions"><button className="btn solid wide" onClick={() => setInfoModal(false)}>Ho capito, sarò onesto</button></div>
                </Overlay>
            )}

            {notification && (
                <div className={`toast ${notification.kind}`} role="status">
                    {notification.kind === 'badge' && <div className="stamp-ring mini">{notification.icon}</div>}
                    <div>
                        <b>{notification.kind === 'badge' ? 'Nuovo timbro' : notification.title}</b>
                        <p>{notification.kind === 'badge' ? notification.title : notification.desc}</p>
                    </div>
                </div>
            )}
        </div>
    );
}

export default App;

// --- GEOMETRIA: in quale comune cade un punto (ray casting) ---
function isPointInFeature(lat, lng, feature) {
    const g = feature.geometry;
    if (g.type === 'Polygon') return isPointInPolygon(lat, lng, g.coordinates[0]);
    if (g.type === 'MultiPolygon') return g.coordinates.some(p => isPointInPolygon(lat, lng, p[0]));
    return false;
}

function isPointInPolygon(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][1], yi = poly[i][0], xj = poly[j][1], yj = poly[j][0];
        if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
}

// Centro approssimato di un comune: media dei vertici dell'anello più grande
function centroidOf(g) {
    const rings = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map(p => p[0]);
    const ring = rings.reduce((a, b) => (b.length > a.length ? b : a));
    let x = 0, y = 0;
    ring.forEach(([lng, lat]) => { x += lng; y += lat; });
    return [y / ring.length, x / ring.length];
}

// Distanza in km tra due punti [lat, lng]
function km([la1, lo1], [la2, lo2]) {
    const r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Disegna la cartolina 1080x1350 (formato post) nello stile della tavoletta e la restituisce come PNG
async function drawPostcard({ geoData, lines, visited, name, insights, total }) {
    await Promise.all([document.fonts.load('500 120px Archivo'), document.fonts.load('italic 400 30px Archivo'), document.fonts.load('600 24px "Archivo Narrow"')]);
    const W = 1080, H = 1350, cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const INK = '#2b2620', PAPER = '#efe9da', SHEET = '#fbf8f0', SEA = '#2f6f9a', MUTED = '#5a5247';

    // Foglio con doppia cornice
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.strokeRect(36, 36, W - 72, H - 72);
    ctx.lineWidth = 4; ctx.strokeRect(46, 46, W - 92, H - 92);
    const mx = 48, my = 48, mw = W - 96, mh = 1040;
    ctx.fillStyle = SHEET; ctx.fillRect(mx, my, mw, mh);
    ctx.save(); ctx.beginPath(); ctx.rect(mx, my, mw, mh); ctx.clip();
    ctx.strokeStyle = 'rgba(127,166,189,.45)'; ctx.lineWidth = 1;
    for (let y = my; y < my + mh; y += 7) { ctx.beginPath(); ctx.moveTo(mx, y + .5); ctx.lineTo(mx + mw, y + .5); ctx.stroke(); }

    // Proiezione semplice: longitudine schiacciata dal coseno della latitudine media
    const k = Math.cos(41.8 * Math.PI / 180), lon0 = 6.6, lon1 = 18.6, lat0 = 35.4, lat1 = 47.1;
    const box = { x: mx + 40, y: my + 30, w: mw - 80, h: mh - 60 };
    const sc = Math.min(box.w / ((lon1 - lon0) * k), box.h / (lat1 - lat0));
    const ox = box.x + (box.w - (lon1 - lon0) * k * sc) / 2, oy = box.y + (box.h - (lat1 - lat0) * sc) / 2;
    const P = ([lng, lat]) => [ox + (lng - lon0) * k * sc, oy + (lat1 - lat) * sc];
    const trace = (g) => {
        const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
        polys.forEach(poly => poly.forEach(ring => ring.forEach((pt, i) => { const [x, y] = P(pt); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); })));
    };
    const traceLines = (g) => {
        const ls = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
        ls.forEach(l => l.forEach((pt, i) => { const [x, y] = P(pt); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }));
    };

    ctx.beginPath(); geoData.features.forEach(f => trace(f.geometry));
    ctx.fillStyle = SHEET; ctx.fill('evenodd');
    geoData.features.forEach(f => {
        const v = visited[getComuneId(f)];
        if (!v) return;
        ctx.beginPath(); trace(f.geometry); ctx.fillStyle = showColor(v.color); ctx.fill('evenodd');
    });
    ctx.lineJoin = 'round';
    ctx.beginPath(); traceLines(lines.coast); ctx.strokeStyle = SEA; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.beginPath(); traceLines(lines.regions); ctx.strokeStyle = INK; ctx.lineWidth = 1.2; ctx.setLineDash([8, 3, 2, 3]); ctx.stroke(); ctx.setLineDash([]);
    ctx.restore();
    ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.beginPath(); ctx.moveTo(48, my + mh); ctx.lineTo(W - 48, my + mh); ctx.stroke();

    // Cartiglio
    const count = Object.keys(visited).length;
    ctx.fillStyle = INK; ctx.textBaseline = 'alphabetic';
    ctx.font = '600 22px "Archivo Narrow"'; ctx.fillStyle = MUTED;
    ctx.letterSpacing = '4px'; ctx.fillText('FOGLIO PERSONALE', 80, my + mh + 52);
    ctx.textAlign = 'right'; ctx.letterSpacing = '1px'; ctx.fillText('COSIMODE.GITHUB.IO/MAPPA-ITALIA', W - 80, my + mh + 52); ctx.textAlign = 'left';
    ctx.fillStyle = INK; ctx.font = '500 96px Archivo'; ctx.letterSpacing = '28px'; ctx.fillText('TRACCE', 76, my + mh + 150);
    ctx.letterSpacing = '0px';
    ctx.font = 'italic 400 30px Archivo'; ctx.fillText(name ? `di ${name}` : 'la mia Italia', 80, my + mh + 196);
    ctx.textAlign = 'right';
    ctx.font = '500 120px Archivo'; ctx.fillText(count.toLocaleString('it-IT'), W - 80, my + mh + 150);
    ctx.font = 'italic 400 26px Archivo'; ctx.fillStyle = MUTED;
    ctx.fillText(`comuni su ${total.toLocaleString('it-IT')} · ${insights ? insights.regions : 0}/20 regioni`, W - 80, my + mh + 196);

    return new Promise((res, rej) => cv.toBlob(b => (b ? res(b) : rej(new Error('toBlob'))), 'image/png'));
}
