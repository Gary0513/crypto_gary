'use client';
    import { useEffect, useState } from 'react';

    export default function PanelSinyalAI() {
    const [sinyalList, setSinyalList] = useState([]);
    const [loading, setLoading] = useState(true);

    const ambilSinyal = async () => {
        try {
        const res = await fetch('/api/sinyal-ai');
        const json = await res.json();
        if (json.status === 'success') {
            setSinyalList(json.data);
        }
        } catch (err) {
        console.error('Gagal mengambil sinyal AI:', err);
        } finally {
        setLoading(false);
        }
    };

    useEffect(() => {
        ambilSinyal();
        const interval = setInterval(ambilSinyal, 15000); // Auto-refresh tiap 15 detik
        return () => clearInterval(interval);
    }, []);

    if (loading) {
        return <div className="p-4 text-gray-400">Memuat sinyal AI Scalping 5m...</div>;
    }

    return (
        <div className="mb-8 bg-gray-900 border border-gray-800 rounded-xl p-5">
        <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
            ⚡ Sinyal AI Scalping 5m & Analisis Berita
            </h2>
            <span className="text-xs text-emerald-400 bg-emerald-950 px-3 py-1 rounded-full border border-emerald-800">
            Live Auto-Update (15s)
            </span>
        </div>

        {sinyalList.length === 0 ? (
            <p className="text-gray-400 text-sm">
            Belum ada sinyal masuk. Pastikan bot Python sedang berjalan.
            </p>
        ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {sinyalList.map((item) => {
                const isLong = item.rekomendasi === 'LONG';
                return (
                <div
                    key={item.id}
                    className="bg-gray-950 border border-gray-800 rounded-lg p-4 flex flex-col justify-between"
                >
                    <div>
                    {/* Header Kartu */}
                    <div className="flex items-center justify-between mb-3">
                        <div>
                        <span className="text-lg font-bold text-white">{item.simbol}</span>
                        <span className="ml-2 text-xs px-2 py-0.5 rounded bg-gray-800 text-gray-300">
                            {item.jalur}
                        </span>
                        </div>
                        <span
                        className={`px-3 py-1 rounded font-bold text-xs ${
                            isLong
                            ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                            : 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                        }`}
                        >
                        {item.rekomendasi}
                        </span>
                    </div>

                    {/* Harga Entry, TP, SL */}
                    <div className="grid grid-cols-3 gap-2 bg-gray-900 p-2.5 rounded-lg mb-3 text-center">
                        <div>
                        <div className="text-[11px] text-gray-400">ENTRY</div>
                        <div className="text-sm font-semibold text-white">
                            ${Number(item.harga_entry).toLocaleString()}
                        </div>
                        </div>
                        <div>
                        <div className="text-[11px] text-gray-400">TP (2x ATR)</div>
                        <div className="text-sm font-semibold text-emerald-400">
                            ${Number(item.take_profit).toLocaleString()}
                        </div>
                        </div>
                        <div>
                        <div className="text-[11px] text-gray-400">SL (1.2x ATR)</div>
                        <div className="text-sm font-semibold text-rose-400">
                            ${Number(item.stop_loss).toLocaleString()}
                        </div>
                        </div>
                    </div>

                    {/* Data Indikator & Derivatif */}
                    <div className="text-xs text-gray-400 space-y-1 mb-3">
                        <div>
                        RSI: <span className="text-gray-200">{item.rsi}</span> | ADX:{' '}
                        <span className="text-gray-200">{item.adx}</span> | Spread:{' '}
                        <span className="text-gray-200">{item.spread_persen}%</span>
                        </div>
                        <div>
                        Funding: <span className="text-gray-200">{item.funding_rate}</span>
                        </div>
                        <div>
                        Fear & Greed: <span className="text-gray-200">{item.fear_greed}</span>
                        </div>
                    </div>

                    {/* Analisis Berita AI */}
                    <div className="border-t border-gray-800 pt-2.5">
                        <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-blue-400">Analisis AI</span>
                        <span className="text-gray-300">Skor: {item.skor_berita}/10</span>
                        </div>
                        <p className="text-xs font-medium text-gray-200 mb-1">{item.judul_berita}</p>
                        <p className="text-xs text-gray-400 leading-relaxed">{item.efek_pasar}</p>
                    </div>
                    </div>

                    <div className="mt-3 pt-2 border-t border-gray-900 flex justify-between items-center text-[11px] text-gray-500">
                    <span>
                        {new Date(item.dibuat_pada).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            timeZone: 'Asia/Jakarta',
                        })}
                    </span>
                    <span className="truncate max-w-[150px]">{item.sumber_acuan}</span>
                    </div>
                </div>
                );
            })}
            </div>
        )}
        </div>
    );
    }