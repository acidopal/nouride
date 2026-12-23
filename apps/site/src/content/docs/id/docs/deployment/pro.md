---
title: Nouride Pro
description: Apa yang ditambahkan Pro ke Community, cara install Community jadi Pro, dan cara memindahkan lisensinya ke mesin lain.
---

Nouride Pro dibuat untuk keluarga atau tim yang memakai satu Nouride bersama. Pro datang dengan lisensi yang dijual di
Nouverse Vault, dan install Community jadi Pro dari dashboard-nya sendiri, di **System**, lalu **License**. Semua yang
ada di dalamnya tetap.

## Yang ditambahkan Pro

| | Community | Pro |
|---|---|---|
| Akun di dashboard | Satu | Satu untuk tiap orang, dengan nama dan password sendiri |
| Yang dilihat sebuah akun | Semuanya | Chat, automation, dan misi miliknya sendiri. Admin bisa melihat milik semua orang |
| Peran | Gak ada | Admin, operator, atau viewer, untuk tiap akun |
| [Masuk dengan Nouverse](/id/docs/deployment/sign-in/) | Gak ada | Ada, di install yang terdaftar di Nouverse |

Selain itu keduanya sama: para agent, semua aplikasi chat, memori, automation, misi, dan
[gateway Nougate](/id/docs/providers/nougate/). Nouride Cloud dan Nouride Box sudah menjalankan Pro, jadi halaman
License di sana gak menawarkan apa-apa.

## Membeli lisensinya

1. Masuk ke dashboard sebagai admin, lalu buka **System** dan **License**.
2. Tekan **Get Pro**. Halaman Nouride Pro di Nouverse Vault terbuka, lengkap dengan harganya. Beli pakai akun
   Nouverse-mu.
3. Lisensinya sekarang ada di **Library**-mu di Nouverse, belum di mesin mana pun. Kembali ke halaman License.

Kalau Pro gak bisa jalan di mesinmu, tombol itu gak ada dan halamannya bilang kenapa:
[Kalau halamannya gak bisa](#kalau-halamannya-gak-bisa).

## Memasangnya di Nouride ini

Ada dua cara, dan hasil akhirnya sama.

- **Connect Nouverse account.** Halamannya menampilkan kode pendek dan tombol **Open Nouverse**. Masuk di sana, di
  perangkat yang sama atau di HP-mu, lalu ketik kodenya. Nouverse menyebut mesin yang meminta: pastikan itu mesinmu,
  lalu pilih lisensinya. Halaman License lanjut sendiri. Kodenya berlaku sepuluh menit.
- **Enter license code.** Di Library-mu, tekan **Get a code** pada lisensinya, lalu ketik kodenya di halaman License.
  Satu kode bisa dipakai sekali, selama tujuh hari.

Setelah itu Community berganti jadi Pro sendiri. Ia mengunduh Pro, memeriksa bahwa Nouverse yang menandatanganinya,
memasangnya, dan restart sekali, saat gak ada yang sedang jalan. Agent, chat, file, dan pengaturanmu tetap, dan kamu
masuk seperti sebelumnya. Kalau Pro gak mau start, Community kembali sendiri dan halaman License bilang begitu.

Pro yang belum punya lisensi memasangnya dengan dua cara yang sama. Gak ada yang berganti dan gak ada yang restart:
lisensi itulah yang membawa update Pro kepadanya.

**Di mesin yang belum punya Nouride**, beli di [Nouverse Vault](https://app.nouverse.tech/vault), lalu pakai perintah
yang ditampilkan Library-mu di samping kodenya. Jalankan di mesin itu, Linux atau Mac, dan ia memasang Pro berikut
lisensinya.

## Memindahkannya ke mesin lain

Satu lisensi untuk satu mesin. Untuk memakainya di mesin lain:

1. Di Library-mu, tekan **Move to another machine** pada lisensinya. Halaman License punya tombol yang sama, yang membuka
   Library-mu.
2. Di mesin yang lain, pasang di Nouride-nya seperti di atas, dengan kode yang baru atau dengan akunmu.

Mesin sebelumnya tetap jalan dengan semua isinya, dan gak menerima update Pro lagi. Yang pindah cuma lisensinya. Untuk
membawa agent dan chat-mu juga, lihat [Pindahkan Nouride ke mesin lain](/id/docs/deployment/move-to-another-machine/).

Kode yang sudah dipakai sebuah mesin ditolak di mesin lain, dan halamannya bilang untuk memindahkan lisensinya dulu.

## Update

Pro yang punya lisensi memasang versi baru sendiri, antara jam 2 dan 5 pagi menurut jam mesinnya, selama gak ada yang
memakainya. **Install updates automatically** di halaman License mematikannya, dan **System**, lalu **Update** memasangnya
saat kamu mau ([Memperbarui](/id/docs/deployment/updating/)). Versi yang ditandai penting oleh Nouverse dipasang jam berapa
pun, begitu gak ada yang sedang jalan, juga saat pilihan itu dimatikan.

## Kalau lisensinya berakhir

Lisensi yang di-refund, atau yang diakhiri atau ditangguhkan Nouverse, gak menghentikan apa pun. Nouride tetap jalan
sebagai Pro yang sekarang, dengan semua isinya, dan gak menerima update Pro lagi. Halaman License bilang apa yang
terjadi dan apa yang bisa kamu lakukan: ambil lisensi lain, atau tulis ke `contact@nouverse.tech` kalau lisensinya
ditangguhkan atau seharusnya gak berakhir.

## Kalau halamannya gak bisa

- **Di dalam container.** Pro gak punya image yang bisa kamu pull. [Pindah ke Pro](/id/docs/deployment/docker/#pindah-ke-pro)
  membawa isi container-mu ke install di mesin yang sama.
- **Di Nouride Home**, di Mac atau perangkat Android. Aplikasinya membawa Nouride sendiri, dan Pro belum ada di dalamnya.
- **Di install yang gak bisa [memperbarui dirinya](/id/docs/deployment/updating/#install-yang-gak-bisa-memperbarui-dirinya-sendiri).**
  Jalankan perintah dari Library-mu sekali saja. Semua isi install-nya tetap.
- **Di mesin yang belum ada Pro-nya.** Halamannya menyebut mesin apa saja yang didukung.
- **Tanpa internet.** Lisensi dan Pro yang dibawanya sama-sama datang dari `service.nouverse.tech`.

## Kembali ke Community

Dua hal mengembalikan Community ke tempat Pro, dan dua-duanya menyimpan isi install-nya:

- `nouride update --rollback --apply`, dengan Nouride berhenti, kembali ke build yang jalan sebelum Pro
  ([Kalau versi barunya salah](/id/docs/deployment/updating/#kalau-versi-barunya-salah)).
- Installer publik, dijalankan lagi, memasang Community terbaru.

Akun yang sudah kamu buat tetap bisa masuk, dan akun baru gak bisa ditambah. Lisensinya tetap di mesin ini, dan halaman
License lalu punya tombol **Change to Pro**.

Community dari sebelum 0.8.72 gak mau start di samping sebuah lisensi. Rollback ke sana menyisihkan lisensinya sendiri,
dan versi berikutnya yang bisa memakainya mengambilnya lagi. Installer gak begitu, jadi jangan pasang yang setua itu di
atas Nouride berlisensi dengan `--version`.

## Yang diketahui Nouverse

Community bertanya ke Nouverse soal Pro hanya saat seorang admin membuka halaman License, atau memasang lisensi di sana.
Ia menyebut versinya dan jenis mesin tempatnya jalan, dan dari situ halamannya tahu apakah ada Pro untuk mesin itu.
Memasang lisensi juga mengirim nama mesinnya dan sebuah rahasia yang dibuat mesin itu sendiri, yang sejak itu dipakai
Nouverse untuk mengenalinya.

Pro yang punya lisensi bertanya ke Nouverse soal update-nya tiap dua puluh menit, dan soal lisensinya tiap jam. Yang
dikirim adalah nomor lisensi dan rahasia itu, versinya, nama dan jenis mesinnya, sidik jari yang membedakan mesin ini
dari yang lain, alamatnya di jaringanmu sendiri, dan bagaimana update terakhirnya berjalan. Gak ada yang dikirim tentang
agent, chat, file, atau pengaturanmu.
