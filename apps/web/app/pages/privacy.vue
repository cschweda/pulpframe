<script setup lang="ts">
/** The privacy note: what PulpFrame keeps, where, and what (if anything) leaves the computer. */
useHead({ title: 'Privacy · PulpFrame' })
</script>

<template>
  <AppPanel title="Privacy">
    <div class="mx-auto max-w-3xl space-y-10 pb-16">
      <p class="text-muted">
        PulpFrame is free, open-source software with no accounts. This page says what it keeps, where, and what leaves your computer. Updated 6 December 2026.
      </p>

      <section id="comics" aria-labelledby="comics-h" class="privacy-section">
        <h2 id="comics-h">Your comics and your reading</h2>
        <p>Your comics are read where they are, on your own computer. They're never uploaded, and PulpFrame never changes them (unless you choose <strong>Delete file…</strong> on a cover, which asks first).</p>
        <p>Your libraries, covers, reading progress and settings are kept on your computer too: in this browser's own storage, or in the desktop app's folder. pulpframe.com only sends the app itself, which is the same for everyone.</p>
      </section>

      <section id="sync" aria-labelledby="sync-h" class="privacy-section">
        <h2 id="sync-h">Sync (off unless you turn it on)</h2>
        <p>Sync carries your reading progress between your computers: which page you're on in each comic, and which you've finished. Comics are never synced.</p>
        <ul>
          <li><strong>What's stored:</strong> your progress, encrypted on your computer with your sync code before it's sent. PulpFrame's server can't read it. It's filed under an anonymous ID made from the code, so the server can't tell whose it is.</li>
          <li><strong>What isn't:</strong> no name, email or password, and no comic files. Comics are known by a fingerprint of their contents, inside the encrypted data.</li>
          <li><strong>Where:</strong> on PulpFrame's server, hosted by DigitalOcean.</li>
          <li><strong>For how long:</strong> until you choose <strong>Delete synced progress…</strong> in Settings, which deletes it at once. A copy that hasn't changed for 400 days is deleted too; if any of your computers still syncs, it simply saves its progress again.</li>
          <li><strong>Addresses:</strong> to limit abuse, the sync service remembers the internet addresses it hears from, in memory only, for about an hour. They're never written down.</li>
          <li><strong>Networks:</strong> so that no one network can take all the space, each stored copy is counted against the network it was first saved from (a block of 256 or more addresses, not yours). On disk that network is written only as a scrambled code made with a secret key kept apart from the data, and it's deleted along with the copy.</li>
        </ul>
        <p>Anyone with your sync code can read and change your synced progress, so keep it to yourself.</p>
      </section>

      <section id="analytics" aria-labelledby="analytics-h" class="privacy-section">
        <h2 id="analytics-h">Visitor counts</h2>
        <p>
          The website at pulpframe.com counts visits with <a href="https://plausible.io/data-policy" class="text-primary underline" target="_blank" rel="noopener">Plausible Analytics</a>,
          which uses no cookies and collects no personal data. The desktop app has no analytics.
        </p>
        <ul>
          <li><strong>What's sent:</strong> that a page was viewed, and for how long and how far down it was read; which kind of page it was, from a fixed list (Home, All comics, a library, a comic's reader, Settings, Help, Status, Privacy, or "other"); the site that linked here; and the browser, operating system, type of device (computer, tablet or phone) and country.</li>
          <li><strong>What isn't:</strong> what you read or search for, or anything you type. The page's real address is never sent, only its kind, so comic and library names, searches and IDs can't be. Clicks on links, downloads and forms aren't counted.</li>
          <li>Plausible doesn't store your internet address. It works out a visitor count with a daily, salted hash that can't follow you from one day to the next.</li>
        </ul>
      </section>

      <section id="server" aria-labelledby="server-h" class="privacy-section">
        <h2 id="server-h">Everything else</h2>
        <ul>
          <li>pulpframe.com keeps no visitor logs. Its web server notes only its own problems (rare, and kept briefly), not visits, sync requests, or requests for missing or forbidden files.</li>
          <li><strong>Try the demo</strong> downloads public-domain comics from pulpframe.com, like any other page.</li>
          <li>The desktop app contacts pulpframe.com only when sync is on, or when you choose <strong>Check again</strong> on its Status page.</li>
        </ul>
        <p>Questions? Ask on <a href="https://github.com/cschweda/pulpframe/issues" class="text-primary underline" target="_blank" rel="noopener">GitHub</a>, where all of PulpFrame's code can be read.</p>
      </section>
    </div>
  </AppPanel>
</template>

<style scoped>
.privacy-section :deep(h2) { font-size: 1.25rem; font-weight: 600; margin-bottom: 0.75rem; }
.privacy-section :deep(p) { margin-top: 0.5rem; }
.privacy-section :deep(ul) { margin-top: 0.5rem; padding-left: 1.25rem; display: grid; gap: 0.375rem; list-style: disc; }
</style>
