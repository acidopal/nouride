---
title: Sign-in yang dipakai bareng
description: Sign in ke sebuah situs sekali, di satu agent, lalu izinkan agent lain memilikinya, dengan izin kamu setiap kali. Apa yang diizinkan, dan cara mengambilnya kembali.
---

Agent mengerjakan sesuatu di situs seperti X atau toko lewat browser miliknya sendiri, di-sign-in sebagai kamu atau
sebagai akun yang kamu buat untuknya. Kamu sign in sekali, di satu agent. Agent lain yang butuh situs yang sama
meminta salinan sign-in itu ke kamu, dan kamu menjawabnya dengan satu tombol.

## Jalannya

**Kamu sign in di satu agent.** Minta saja: "sign in ke x.com, password-nya aku ketik sendiri". Ia membuka browser yang
kamu lihat dan pakai dari browser kamu sendiri, atau mengambil alih session browser yang sudah kamu pakai sign in
([caranya](/id/docs/manual/skills/#bawaan), di bagian **browser-automation**). Setelah kamu selesai, sign-in itu
disimpannya di foldernya sendiri, dan ia bilang dalam satu baris bahwa agent kamu yang lain bisa memakainya juga. Ia
gak bertanya apa-apa.

**Agent lain membutuhkannya.** Minta Nestor memposting sesuatu di X. Ia melihat Nouva sudah sign in di sana, lalu
bertanya ke kamu di chat itu:

> Nestor asks for a copy of Nouva's sign-in to x.com (@annas_shop). With it Nestor can do all that account can there,
> and wherever else that browser is signed in. After a new sign-in there at any agent that has it, the others get that
> one too, without asking.

Izinkan, dan Nestor melanjutkan apa yang kamu minta. Tolak, dan gak ada yang disalin: Nestor bilang apa yang gak bisa
dikerjakannya tanpa itu, dan gak bertanya lagi di percakapan itu.

**Atau berikan duluan.** Bilang ke agent yang memilikinya: "kasih ke Nestor dan Nexa". Itu satu pertanyaan untuk semua
yang kamu sebut. Kalau salah satunya sudah punya sign-in sendiri di sana, pertanyaannya bilang bahwa itu akan diganti.

## Apa yang diizinkan

- **Akun itu, untuk agent-agent itu.** Akun lain, atau agent lain, adalah pertanyaan baru.
- **Masing-masing punya salinannya.** Gak ada agent yang diizinkan masuk ke folder pribadi agent lain: salinannya masuk
  ke foldernya sendiri.
- **Sampai kamu mengambilnya kembali.** Situs sesekali mengakhiri sebuah sign-in. Agent pertama yang menemuinya meminta
  kamu sign in lagi. Kamu melakukannya sekali, dan setiap agent yang kamu izinkan mendapat yang baru, tanpa pertanyaan.

Pertanyaannya datang di [setiap tingkat approval](/id/docs/manual/approvals/#daftar-tetap), `trusted` juga. Cuma admin
yang menjawabnya, dan gak ada pilihan "selalu".

Yang ikut disalin adalah apa yang membuat browser itu tetap sign in. Password dan kartu yang disimpan browser itu,
riwayatnya, dan ekstensinya tetap di tempatnya.

Salinan dibuat saat gak ada yang membuka browser-nya. Kalau sedang ada yang terbuka, agent bilang begitu, dan
salinannya dibuat sendiri begitu browser itu ditutup.

## Mengambilnya kembali

**Settings → Secrets → Sign-ins** menampilkan setiap situs dan akun, beserta agent yang memilikinya. **Remove** di salah
satunya menutup browser yang sedang ia buka di sana dan menghapus salinannya. Yang lain tetap sign in.

Cuma sign out di situsnya sendiri yang pasti mengakhiri sebuah sign-in, dan itu mengeluarkan semua agent. Situsnya juga
bisa mengakhirinya sendiri.

## File, password, dan pekerjaan yang dikerjakan bareng

- **Yang dikerjakan agent bersama-sama ditaruh di folder bersama**, `workspace/shared/`, yang dibaca dan ditulis semua
  agent. Kalau cuma beberapa yang boleh, pakai salah satu folder kamu dan
  [berikan ke masing-masing](/id/docs/manual/folders/).
- **File di folder pribadi satu agent disalin, sekali.** Nash butuh catatan yang disimpan Nouva: satu pertanyaan, dan
  Nash punya salinannya. Sejak itu masing-masing punya sendiri, dan perubahan di satu gak sampai ke yang lain.
- **Password atau API key** gak disalin dengan cara ini. Simpan di halaman **Secrets**, dan tentukan di sana agent mana
  yang boleh memakainya.

## Yang gak dilakukannya

- **Login milik sebuah program gak disalin,** misalnya yang disimpan `gh` atau `aws` di folder tersembunyi, begitu juga
  apa pun yang akan jalan sendiri atas nama agent lain. Sign in ke situ di masing-masing agent.
- **Situsnya bisa saja gak suka.** Dua agent di satu akun terlihat seperti satu orang dengan dua browser. Situs bisa
  mengakhiri salah satunya, meminta pemeriksaan, atau mengikat sign-in ke browser tempat ia dibuat. Di situs seperti itu
  tiap agent sign in sendiri.
- **Ini untuk sebuah sign-in atau folder kecil:** paling banyak 5.000 file dan 256 MB.
- **[Agent yang terbuka untuk semua orang](/id/docs/manual/access/#agent-yang-terbuka-untuk-semua-orang)** gak memberi
  salinan dan gak mendapatkannya.

Sign-in dari sebelum 0.8.72 masuk ke daftar begitu agent-nya memakainya lagi. Sampai saat itu, agent yang butuh situs itu
bertanya dulu ke agent yang mungkin memilikinya.
