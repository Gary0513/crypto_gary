import { NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const getSql = () => neon(process.env.DATABASE_URL);

// GET: Ambil daftar koin yang aktif di watchlist
export async function GET() {
  try {
    const sql = getSql();
    const rows = await sql`SELECT * FROM watchlist_koin WHERE aktif = TRUE ORDER BY id ASC`;
    return NextResponse.json({ status: 'success', data: rows });
  } catch (error) {
    return NextResponse.json({ status: 'error', message: error.message }, { status: 500 });
  }
}

// POST: Tambah koin baru ke watchlist (contoh body: { "simbol": "PEPEUSDT" })
export async function POST(request) {
  try {
    const sql = getSql();
    const { simbol } = await request.json();

    if (!simbol) {
      return NextResponse.json({ status: 'error', message: 'Simbol koin wajib diisi' }, { status: 400 });
    }

    const formatSimbol = simbol.toUpperCase().replace('/', '');
    const result = await sql`
      INSERT INTO watchlist_koin (simbol, aktif)
      VALUES (${formatSimbol}, TRUE)
      ON CONFLICT (simbol) DO UPDATE SET aktif = TRUE
      RETURNING *
    `;

    return NextResponse.json({ status: 'success', data: result[0] });
  } catch (error) {
    return NextResponse.json({ status: 'error', message: error.message }, { status: 500 });
  }
}

// DELETE: Hapus koin dari watchlist (contoh: /api/watchlist?simbol=DOGEUSDT)
export async function DELETE(request) {
  try {
    const sql = getSql();
    const { searchParams } = new URL(request.url);
    const simbol = searchParams.get('simbol');

    if (!simbol) {
      return NextResponse.json({ status: 'error', message: 'Parameter simbol wajib ada' }, { status: 400 });
    }

    await sql`DELETE FROM watchlist_koin WHERE simbol = ${simbol.toUpperCase()}`;
    return NextResponse.json({ status: 'success', message: `${simbol} dihapus dari watchlist` });
  } catch (error) {
    return NextResponse.json({ status: 'error', message: error.message }, { status: 500 });
  }
}
