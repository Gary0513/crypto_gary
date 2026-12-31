'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Minus,
  RefreshCw,
  PlusCircle,
  BookOpen,
  Star,
  Trash2,
  CheckCircle2,
  X,
  Activity,
  Clock,
  Zap,
  Newspaper,
  Heart,
  QrCode
} from 'lucide-react';


export default function TradingDashboard() {
  const [activeTab, setActiveTab] = useState('screener');
  const [timeframe, setTimeframe] = useState('15m');
  const [screenerData, setScreenerData] = useState(null);
  const [loadingScreener, setLoadingScreener] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [jurnalList, setJurnalList] = useState([]);
  const [loadingJurnal, setLoadingJurnal] = useState(false);

  const [watchlist, setWatchlist] = useState([]);
  const [newSymbol, setNewSymbol] = useState('');
  const [loadingWatchlist, setLoadingWatchlist] = useState(false);
  const [aiSignals, setAiSignals] = useState([]);
  const [loadingAi, setLoadingAi] = useState(false);
  const [filterJalur, setFilterJalur] = useState('SEMUA'); 

  const fetchAiSignals = async () => {
    setLoadingAi(true);
    try {
      const res = await fetch(`/api/sinyal-ai?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json();
      if (json.status === 'success') {
        setAiSignals(json.data || []);
      }
    } catch (err) {
      console.error('Gagal memuat sinyal AI:', err);
    } finally {
      setLoadingAi(false);
    }
  };

  const [entryModal, setEntryModal] = useState(null);
  const [entryForm, setEntryForm] = useState({
    pair: '',
    posisi: 'BUY',
    harga_masuk: '',
    target_tp: '',
    stop_loss: '',
    catatan: ''
  });
  const [submittingEntry, setSubmittingEntry] = useState(false);

  const [closeModal, setCloseModal] = useState(null);
  const [qrisModal, setQrisModal] = useState(false);
  const [hargaKeluar, setHargaKeluar] = useState('');
  const [submittingClose, setSubmittingClose] = useState(false);

  const [toast, setToast] = useState(null);

  const showToast = (msg, type = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  };

  const fetchScreener = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const res = await fetch(`/api/screener?tf=${timeframe}`);
      const json = await res.json();
      if (json.status === 'success') {
        setScreenerData(json);
      }
    } catch (err) {
      console.error('Gagal memuat screener:', err);
    } finally {
      setLoadingScreener(false);
      setRefreshing(false);
    }
  }, [timeframe]);

  const fetchJurnal = async () => {
    setLoadingJurnal(true);
    try {
      const res = await fetch('/api/jurnal');
      const json = await res.json();
      if (json.status === 'success') {
        setJurnalList(json.data || []);
      }
    } catch (err) {
      console.error('Gagal memuat jurnal:', err);
    } finally {
      setLoadingJurnal(false);
    }
  };

  const fetchWatchlist = async () => {
    setLoadingWatchlist(true);
    try {
      const res = await fetch('/api/watchlist');
      const json = await res.json();
      if (json.status === 'success') {
        setWatchlist(json.data || []);
      }
    } catch (err) {
      console.error('Gagal memuat watchlist:', err);
    } finally {
      setLoadingWatchlist(false);
    }
  };

  useEffect(() => {
    setLoadingScreener(true);
    fetchScreener();
    const interval = setInterval(() => fetchScreener(false), 15000);
    return () => clearInterval(interval);
  }, [fetchScreener]);

  useEffect(() => {
    if (activeTab === 'jurnal') fetchJurnal();
    if (activeTab === 'watchlist') fetchWatchlist();
    if (activeTab === 'ai_scalping') {
      fetchAiSignals();
      const timer = setInterval(fetchAiSignals, 15000);
      return () => clearInterval(timer);
    }
  }, [activeTab]);



  const openQuickEntry = (coinItem, defaultPosisi) => {
    setEntryForm({
      pair: coinItem.pair,
      posisi: defaultPosisi,
      harga_masuk: coinItem.harga.toString(),
      target_tp: '',
      stop_loss: '',
      catatan: `${coinItem.alasan} (TF ${timeframe})`
    });
    setEntryModal(coinItem);
  };

  const handleCreateJurnal = async (e) => {
    e.preventDefault();
    setSubmittingEntry(true);
    try {
      const res = await fetch('/api/jurnal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pair: entryForm.pair,
          posisi: entryForm.posisi,
          harga_masuk: parseFloat(entryForm.harga_masuk),
          target_tp: entryForm.target_tp ? parseFloat(entryForm.target_tp) : null,
          stop_loss: entryForm.stop_loss ? parseFloat(entryForm.stop_loss) : null,
          catatan: entryForm.catatan
        })
      });
      const json = await res.json();
      if (json.status === 'success') {
        showToast(`Posisi ${entryForm.posisi} ${entryForm.pair} berhasil dicatat!`);
        setEntryModal(null);
        if (activeTab === 'jurnal') fetchJurnal();
      } else {
        showToast(json.message || 'Gagal mencatat jurnal', 'error');
      }
    } catch (err) {
      showToast('Terjadi kesalahan koneksi database', 'error');
    } finally {
      setSubmittingEntry(false);
    }
  };

  const handleClosePosition = async (e) => {
    e.preventDefault();
    if (!closeModal || !hargaKeluar) return;
    setSubmittingClose(true);
    try {
      const res = await fetch('/api/jurnal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: closeModal.id,
          harga_keluar: parseFloat(hargaKeluar)
        })
      });
      const json = await res.json();
      if (json.status === 'success') {
        showToast(`Posisi ${closeModal.pair} ditutup (PnL: ${json.data.profit_loss_persen}%)`);
        setCloseModal(null);
        setHargaKeluar('');
        fetchJurnal();
      } else {
        showToast(json.message || 'Gagal menutup posisi', 'error');
      }
    } catch (err) {
      showToast('Gagal terhubung ke server', 'error');
    } finally {
      setSubmittingClose(false);
    }
  };

  const handleAddWatchlist = async (e) => {
    e.preventDefault();
    if (!newSymbol.trim()) return;
    try {
      const res = await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ simbol: newSymbol.trim() })
      });
      const json = await res.json();
      if (json.status === 'success') {
        showToast(`${json.data.simbol} ditambahkan ke watchlist`);
        setNewSymbol('');
        fetchWatchlist();
      } else {
        showToast(json.message || 'Gagal menambah koin', 'error');
      }
    } catch (err) {
      showToast('Error koneksi ke database', 'error');
    }
  };

  const handleDeleteWatchlist = async (simbol) => {
    try {
      const res = await fetch(`/api/watchlist?simbol=${simbol}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.status === 'success') {
        showToast(`${simbol} dihapus dari watchlist`);
        fetchWatchlist();
      }
    } catch (err) {
      showToast('Gagal menghapus koin', 'error');
    }
  };

  const formatPrice = (price) => {
    if (price === null || price === undefined) return '-';
    const num = Number(price);
    if (num < 0.01) return `$${num.toFixed(6)}`;
    if (num < 1) return `$${num.toFixed(4)}`;
    return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-16">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-2xl border text-sm font-medium flex items-center gap-2 transition-all ${
            toast.type === 'error'
              ? 'bg-rose-950/90 border-rose-500/50 text-rose-200'
              : 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-slate-950/85 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
              <Activity className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="font-bold text-base sm:text-lg tracking-tight leading-none">
                CryptoPulse <span className="text-emerald-400">Screener</span>
              </h1>
              <p className="text-[11px] text-slate-400 mt-0.5 hidden sm:block">
                Bybit Spot Real-Time • RSI & EMA Scanner
              </p>
            </div>
          </div>

          {/* Tab Switcher */}
          <nav className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setActiveTab('screener')}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 ${
                activeTab === 'screener'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <span>Screener</span>
            </button>
            <button
              onClick={() => setActiveTab('jurnal')}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 ${
                activeTab === 'jurnal'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen className="w-4 h-4 text-sky-400" />
              <span>Jurnal</span>
            </button>
            <button
              onClick={() => setActiveTab('watchlist')}
              className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 ${
                activeTab === 'watchlist'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Star className="w-4 h-4 text-amber-400" />
              <span>Watchlist</span>
            </button>

            <button
            onClick={() => setActiveTab('ai_scalping')}
            className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 ${
              activeTab === 'ai_scalping'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Zap className="w-4 h-4 text-purple-400" />
            <span>AI Scalping 5m</span>
          </button>
                    <button
            onClick={() => setQrisModal(true)}
            className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5"
          >
            <Heart className="w-4 h-4 text-rose-400 fill-rose-400" />
            <span className="hidden md:inline">Donasi QRIS</span>
          </button>

          </nav>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-6">
        {/* ==================== TAB 1: SCREENER ==================== */}
        {activeTab === 'screener' && (
          <div>
            {/* Controls & Summary Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 bg-slate-900/50 border border-slate-800/80 p-4 rounded-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-400 font-medium mr-1">Timeframe:</span>
                {['5m', '15m', '1h', '4h', '1d'].map((tf) => (
                  <button
                    key={tf}
                    onClick={() => setTimeframe(tf)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                      timeframe === tf
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {tf.toUpperCase()}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-4">
                {screenerData?.timestamp && (
                  <span className="text-xs text-slate-400 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    Update:{' '}
                    {new Date(screenerData.timestamp).toLocaleTimeString('id-ID', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit'
                    })}
                  </span>
                )}
                <button
                  onClick={() => fetchScreener(true)}
                  disabled={refreshing}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 transition-all disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {/* Stats Overview */}
            {screenerData?.ringkasan && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
                <div className="bg-slate-900/60 border border-slate-800 p-3.5 rounded-xl">
                  <p className="text-xs text-slate-400">Total Dipindai</p>
                  <p className="text-xl font-bold mt-1">{screenerData.ringkasan.totalDipindai} Koin</p>
                </div>
                <div className="bg-emerald-950/20 border border-emerald-500/20 p-3.5 rounded-xl">
                  <p className="text-xs text-emerald-400">Peluang Naik</p>
                  <p className="text-xl font-bold text-emerald-400 mt-1">
                    {screenerData.ringkasan.jumlahNaik} Koin
                  </p>
                </div>
                <div className="bg-rose-950/20 border border-rose-500/20 p-3.5 rounded-xl">
                  <p className="text-xs text-rose-400">Peluang Turun</p>
                  <p className="text-xl font-bold text-rose-400 mt-1">
                    {screenerData.ringkasan.jumlahTurun} Koin
                  </p>
                </div>
                <div className="bg-slate-900/60 border border-slate-800 p-3.5 rounded-xl">
                  <p className="text-xs text-slate-400">Konsolidasi / Netral</p>
                  <p className="text-xl font-bold text-slate-300 mt-1">
                    {screenerData.ringkasan.jumlahNetral} Koin
                  </p>
                </div>
              </div>
            )}

            {loadingScreener ? (
              <div className="py-20 text-center text-slate-400 text-sm">
                Memindai data candlestick Bybit & menghitung RSI/EMA...
              </div>
            ) : (
              <>
                {/* Main Two-Column Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
                  {/* Column 1: Peluang Naik */}
                  <section className="bg-slate-900/40 border border-emerald-500/25 rounded-2xl p-5">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="text-base font-bold text-emerald-400 flex items-center gap-2">
                        <TrendingUp className="w-5 h-5" />
                        <span>Berpeluang NAIK ({screenerData?.data?.peluangNaik?.length || 0})</span>
                      </h2>
                      <span className="text-[11px] bg-emerald-500/10 text-emerald-300 px-2.5 py-0.5 rounded-full border border-emerald-500/20">
                        Bullish / Oversold
                      </span>
                    </div>

                    {screenerData?.data?.peluangNaik?.length === 0 ? (
                      <div className="py-10 text-center text-xs text-slate-500 bg-slate-950/50 rounded-xl border border-slate-800/60">
                        Belum ada koin yang memenuhi sinyal naik pada timeframe {timeframe}.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {screenerData?.data?.peluangNaik?.map((item) => (
                          <div
                            key={item.simbol}
                            className="bg-slate-950/90 border border-slate-800 hover:border-emerald-500/40 p-4 rounded-xl transition-all"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-base">{item.pair}</span>
                                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                                    Skor {item.skorPeluang}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-300 mt-1">{item.alasan}</p>
                              </div>
                              <div className="text-right">
                                <p className="font-mono font-bold text-base text-emerald-400">
                                  {formatPrice(item.harga)}
                                </p>
                                <p
                                  className={`text-[11px] font-mono ${
                                    item.perubahanLilinPersen >= 0
                                      ? 'text-emerald-400'
                                      : 'text-rose-400'
                                  }`}
                                >
                                  {item.perubahanLilinPersen >= 0 ? '+' : ''}
                                  {item.perubahanLilinPersen}%
                                </p>
                              </div>
                            </div>

                            <div className="mt-3 pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                              <div className="flex items-center gap-3 font-mono">
                                <span>RSI: {item.indikator.rsi}</span>
                                <span>Vol: {item.indikator.rasioVolume}x</span>
                              </div>
                              <button
                                onClick={() => openQuickEntry(item, 'BUY')}
                                className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 font-sans font-medium flex items-center gap-1 transition-all"
                              >
                                <PlusCircle className="w-3.5 h-3.5" />
                                <span>Catat BUY</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Column 2: Peluang Turun */}
                  <section className="bg-slate-900/40 border border-rose-500/25 rounded-2xl p-5">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="text-base font-bold text-rose-400 flex items-center gap-2">
                        <TrendingDown className="w-5 h-5" />
                        <span>Berpeluang TURUN ({screenerData?.data?.peluangTurun?.length || 0})</span>
                      </h2>
                      <span className="text-[11px] bg-rose-500/10 text-rose-300 px-2.5 py-0.5 rounded-full border border-rose-500/20">
                        Bearish / Overbought
                      </span>
                    </div>

                    {screenerData?.data?.peluangTurun?.length === 0 ? (
                      <div className="py-10 text-center text-xs text-slate-500 bg-slate-950/50 rounded-xl border border-slate-800/60">
                        Belum ada koin yang memenuhi sinyal turun pada timeframe {timeframe}.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {screenerData?.data?.peluangTurun?.map((item) => (
                          <div
                            key={item.simbol}
                            className="bg-slate-950/90 border border-slate-800 hover:border-rose-500/40 p-4 rounded-xl transition-all"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-base">{item.pair}</span>
                                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-rose-500/15 text-rose-400">
                                    Skor {item.skorPeluang}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-300 mt-1">{item.alasan}</p>
                              </div>
                              <div className="text-right">
                                <p className="font-mono font-bold text-base text-rose-400">
                                  {formatPrice(item.harga)}
                                </p>
                                <p
                                  className={`text-[11px] font-mono ${
                                    item.perubahanLilinPersen >= 0
                                      ? 'text-emerald-400'
                                      : 'text-rose-400'
                                  }`}
                                >
                                  {item.perubahanLilinPersen >= 0 ? '+' : ''}
                                  {item.perubahanLilinPersen}%
                                </p>
                              </div>
                            </div>

                            <div className="mt-3 pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                              <div className="flex items-center gap-3 font-mono">
                                <span>RSI: {item.indikator.rsi}</span>
                                <span>Vol: {item.indikator.rasioVolume}x</span>
                              </div>
                              <button
                                onClick={() => openQuickEntry(item, 'SELL')}
                                className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-sans font-medium flex items-center gap-1 transition-all"
                              >
                                <PlusCircle className="w-3.5 h-3.5" />
                                <span>Catat SELL</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>

                {/* Neutral Coins Accordion / Compact List */}
                {screenerData?.data?.netral?.length > 0 && (
                  <section className="bg-slate-900/30 border border-slate-800/80 rounded-2xl p-5">
                    <h3 className="text-sm font-semibold text-slate-400 mb-3 flex items-center gap-2">
                      <Minus className="w-4 h-4" />
                      <span>Koin Netral / Konsolidasi ({screenerData.data.netral.length})</span>
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                      {screenerData.data.netral.map((item) => (
                        <div
                          key={item.simbol}
                          className="bg-slate-950/80 border border-slate-800/80 p-3 rounded-xl flex items-center justify-between"
                        >
                          <div>
                            <p className="text-xs font-bold">{item.pair}</p>
                            <p className="text-[11px] text-slate-400 font-mono">
                              RSI {item.indikator.rsi}
                            </p>
                          </div>
                          <span className="text-xs font-mono text-slate-300">
                            {formatPrice(item.harga)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        )}

        {/* ==================== TAB 2: JURNAL TRADING ==================== */}
        {activeTab === 'jurnal' && (
          <div>
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="text-lg font-bold">Jurnal & Riwayat Trading</h2>
                <p className="text-xs text-slate-400">
                  Riwayat
                </p>
              </div>
              <button
                onClick={() => {
                  setEntryForm({
                    pair: 'BTC/USDT',
                    posisi: 'BUY',
                    harga_masuk: '',
                    target_tp: '',
                    stop_loss: '',
                    catatan: ''
                  });
                  setEntryModal({ pair: 'Manual Entry' });
                }}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-all"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Tambah Catatan</span>
              </button>
            </div>

            {loadingJurnal ? (
              <div className="py-16 text-center text-sm text-slate-400">
                Mengambil data jurnal dari Neon...
              </div>
            ) : jurnalList.length === 0 ? (
              <div className="py-16 text-center bg-slate-900/40 border border-slate-800 rounded-2xl">
                <p className="text-sm text-slate-400">Belum ada catatan transaksi di jurnal.</p>
                <p className="text-xs text-slate-500 mt-1">
                  Klik tombol "Catat BUY / SELL" pada kartu koin di tab Screener untuk mulai mencatat.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto bg-slate-900/40 border border-slate-800 rounded-2xl">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                      <th className="py-3.5 px-4">Pair</th>
                      <th className="py-3.5 px-4">Posisi</th>
                      <th className="py-3.5 px-4">Harga Masuk</th>
                      <th className="py-3.5 px-4">Harga Keluar</th>
                      <th className="py-3.5 px-4">PnL (%)</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-4">Catatan</th>
                      <th className="py-3.5 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-xs sm:text-sm">
                    {jurnalList.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-900/60">
                        <td className="py-3.5 px-4 font-bold">{row.pair}</td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              row.posisi === 'BUY'
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : 'bg-rose-500/15 text-rose-400'
                            }`}
                          >
                            {row.posisi}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 font-mono">{formatPrice(row.harga_masuk)}</td>
                        <td className="py-3.5 px-4 font-mono">
                          {row.harga_keluar ? formatPrice(row.harga_keluar) : '-'}
                        </td>
                        <td className="py-3.5 px-4 font-mono font-bold">
                          {row.profit_loss_persen !== null ? (
                            <span
                              className={
                                Number(row.profit_loss_persen) >= 0
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                              }
                            >
                              {Number(row.profit_loss_persen) >= 0 ? '+' : ''}
                              {row.profit_loss_persen}%
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full ${
                              row.status === 'OPEN'
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-400 max-w-xs truncate">
                          {row.catatan || '-'}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          {row.status === 'OPEN' && (
                            <button
                              onClick={() => {
                                setCloseModal(row);
                                setHargaKeluar('');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-xs font-medium"
                            >
                              Tutup Posisi
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 3: WATCHLIST ==================== */}
        {activeTab === 'watchlist' && (
          <div className="max-w-2xl mx-auto">
            <div className="mb-6">
              <h2 className="text-lg font-bold">Kelola Watchlist Koin</h2>
              <p className="text-xs text-slate-400">
                Simpan daftar simbol koin Bybit Spot favorit Anda di database Neon
              </p>
            </div>

            <form onSubmit={handleAddWatchlist} className="flex gap-2 mb-6">
              <input
                type="text"
                placeholder="Contoh: PEPEUSDT atau SUIUSDT"
                value={newSymbol}
                onChange={(e) => setNewSymbol(e.target.value)}
                className="flex-1 bg-slate-900 border border-slate-800 focus:border-emerald-500 rounded-xl px-4 py-2.5 text-sm outline-none uppercase"
              />
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-semibold transition-all"
              >
                Tambah
              </button>
            </form>

            {loadingWatchlist ? (
              <div className="py-12 text-center text-sm text-slate-400">Memuat watchlist...</div>
            ) : watchlist.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500 bg-slate-900/40 border border-slate-800 rounded-2xl">
                Belum ada koin di watchlist database.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {watchlist.map((w) => (
                  <div
                    key={w.id}
                    className="bg-slate-900/60 border border-slate-800 px-4 py-3 rounded-xl flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2.5">
                      <Star className="w-4 h-4 text-amber-400 fill-amber-400/20" />
                      <span className="font-bold text-sm">{w.simbol}</span>
                    </div>
                    <button
                      onClick={() => handleDeleteWatchlist(w.simbol)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-all"
                      title="Hapus dari watchlist"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
                {/* ==================== TAB 4: AI SCALPING 5M ==================== */}
        {activeTab === 'ai_scalping' && (
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 bg-slate-900/50 border border-purple-500/30 p-4 rounded-2xl">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Zap className="w-5 h-5 text-purple-400" />
                  <span>Dual-Engine AI Scalping 5m (All Coins)</span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Kombinasi Grafik 5m/15m EMA100 + CoinDesk, Cointelegraph, Decrypt, The Block & Funding Rate
                </p>
              </div>
              <button
                onClick={fetchAiSignals}
                disabled={loadingAi}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 transition-all"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAi ? 'animate-spin' : ''}`} />
                <span>Refresh Sinyal</span>
              </button>
            </div>

            {loadingAi && aiSignals.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-400">
                Memuat sinyal AI & analisis berita
              </div>
            ) : aiSignals.length === 0 ? (
              <div className="py-16 text-center bg-slate-900/40 border border-slate-800 rounded-2xl">
                <p className="text-sm text-slate-300">Belum ada sinyal AI masuk.</p>
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-medium mb-3">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                  <span>Radar AI Aktif — Memantau Pasar 24/7</span>
                </div>
                <p className="text-slate-200 font-semibold text-sm">
                  Menunggu Momentum Setup Valid (Timeframe 5m & 15m)
                </p>
                <p className="text-xs text-slate-400 mt-1.5 max-w-md mx-auto leading-relaxed">
                  Sistem otomatis menyaring volume transaksi, tren EMA100, serta sentimen berita global setiap 5 menit. Kartu eksekusi akan muncul saat peluang memenuhi syarat.
                </p>

              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {aiSignals.map((item) => {
                  const isLong = item.rekomendasi === 'LONG';
                  return (
                    <div
                      key={item.id}
                      className="bg-slate-900/70 border border-slate-800 hover:border-purple-500/40 rounded-2xl p-5 flex flex-col justify-between transition-all"
                    >
                      <div>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-base text-white">{item.simbol}</span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                              {item.jalur}
                            </span>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                              isLong
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                            }`}
                          >
                            {item.rekomendasi}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 bg-slate-950/90 border border-slate-800/80 p-3 rounded-xl mb-3 text-center font-mono">
                          <div>
                            <p className="text-[10px] text-slate-400 font-sans">ENTRY</p>
                            <p className="text-xs font-bold text-white mt-0.5">
                              {formatPrice(item.harga_entry)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-400 font-sans">TP (2x ATR)</p>
                            <p className="text-xs font-bold text-emerald-400 mt-0.5">
                              {formatPrice(item.take_profit)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-400 font-sans">SL (1.2x ATR)</p>
                            <p className="text-xs font-bold text-rose-400 mt-0.5">
                              {formatPrice(item.stop_loss)}
                            </p>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-400 space-y-1 mb-3 font-mono bg-slate-950/40 p-2.5 rounded-lg">
                          <div className="flex justify-between">
                            <span>RSI: <b className="text-slate-200">{item.rsi}</b></span>
                            <span>ADX: <b className="text-slate-200">{item.adx}</b></span>
                            <span>Spread: <b className="text-slate-200">{item.spread_persen}%</b></span>
                          </div>
                          <div>Funding: <span className="text-slate-200">{item.funding_rate}</span></div>
                          <div>Fear & Greed: <span className="text-slate-200">{item.fear_greed}</span></div>
                        </div>

                        <div className="border-t border-slate-800/80 pt-3">
                          <div className="flex items-center justify-between text-xs mb-1.5">
                            <span className="font-semibold text-purple-400 flex items-center gap-1">
                              <Newspaper className="w-3.5 h-3.5" />
                              <span>Efek Berita Pasar</span>
                            </span>
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                              Skor AI: {item.skor_berita}/10
                            </span>
                          </div>
                          <p className="text-xs font-semibold text-slate-200 mb-1">
                            {item.judul_berita}
                          </p>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            {item.efek_pasar}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500">
                          {new Date(item.dibuat_pada).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            timeZone: 'Asia/Jakarta'
                          })} WIB
                        </span>
                        <button
                          onClick={() => {
                            setEntryForm({
                              pair: item.simbol,
                              posisi: isLong ? 'BUY' : 'SELL',
                              harga_masuk: Number(item.harga_entry).toString(),
                              target_tp: Number(item.take_profit).toString(),
                              stop_loss: Number(item.stop_loss).toString(),
                              catatan: `[AI ${item.jalur}] ${item.judul_berita}`
                            });
                            setEntryModal({ pair: item.simbol });
                          }}
                          className="px-2.5 py-1 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 text-xs font-medium flex items-center gap-1 transition-all"
                        >
                          <PlusCircle className="w-3.5 h-3.5" />
                          <span>Catat ke Jurnal</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

      </main>

      {/* ==================== MODAL: CATAT POSISI BARU ==================== */}
      {entryModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base">Catat Posisi ke Jurnal Neon</h3>
              <button
                onClick={() => setEntryModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateJurnal} className="space-y-3.5 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Pair Koin</label>
                  <input
                    type="text"
                    required
                    value={entryForm.pair}
                    onChange={(e) => setEntryForm({ ...entryForm, pair: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Arah Posisi</label>
                  <select
                    value={entryForm.posisi}
                    onChange={(e) => setEntryForm({ ...entryForm, posisi: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 outline-none"
                  >
                    <option value="BUY">BUY (Long)</option>
                    <option value="SELL">SELL (Short)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Harga Masuk ($)</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={entryForm.harga_masuk}
                  onChange={(e) => setEntryForm({ ...entryForm, harga_masuk: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Target TP (Opsional)</label>
                  <input
                    type="number"
                    step="any"
                    value={entryForm.target_tp}
                    onChange={(e) => setEntryForm({ ...entryForm, target_tp: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Stop Loss (Opsional)</label>
                  <input
                    type="number"
                    step="any"
                    value={entryForm.stop_loss}
                    onChange={(e) => setEntryForm({ ...entryForm, stop_loss: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Catatan / Alasan Entry</label>
                <textarea
                  rows={2}
                  value={entryForm.catatan}
                  onChange={(e) => setEntryForm({ ...entryForm, catatan: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs outline-none"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEntryModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-xs font-medium"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingEntry}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold disabled:opacity-50"
                >
                  {submittingEntry ? 'Menyimpan...' : 'Simpan ke Jurnal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: TUTUP POSISI ==================== */}
      {closeModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-sm w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base">Tutup Posisi {closeModal.pair}</h3>
              <button
                onClick={() => setCloseModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-400 mb-4">
              Posisi <span className="font-bold text-white">{closeModal.posisi}</span> di harga masuk{' '}
              <span className="font-mono text-white">{formatPrice(closeModal.harga_masuk)}</span>.
              Masukkan harga jual/keluar untuk menghitung PnL otomatis.
            </p>
            <form onSubmit={handleClosePosition} className="space-y-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Harga Keluar ($)</label>
                <input
                  type="number"
                  step="any"
                  required
                  autoFocus
                  value={hargaKeluar}
                  onChange={(e) => setHargaKeluar(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono text-sm outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCloseModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-xs font-medium"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingClose}
                  className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold disabled:opacity-50"
                >
                  {submittingClose ? 'Memproses...' : 'Konfirmasi Tutup'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

       {/* ==================== MODAL DONASI QRIS ==================== */}
    {qrisModal && (
      <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-sm p-6 shadow-2xl text-center">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-base flex items-center gap-2 text-white">
              <QrCode className="w-5 h-5 text-emerald-400" />
              <span>Dukung Pengembangan Web</span>
            </h3>
            <button onClick={() => setQrisModal(false)} className="text-slate-400 hover:text-white">
              <X className="w-5 h-5" />
            </button>
          </div>
          <p className="text-xs text-slate-400 mb-4">
            Scan QRIS di bawah untuk mendukung biaya server & API AI:
          </p>
          <div className="bg-white p-3 rounded-xl inline-block mx-auto mb-4 shadow-lg">
            <img src="/qris.png" alt="QRIS Donasi" className="w-60 h-60 object-contain mx-auto" />
          </div>
          <button
            onClick={() => setQrisModal(false)}
            className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-all"
          >
            Tutup
          </button>
        </div>
      </div>
    )}

    </div>
  );
}