<template>
  <UApp>
    <a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded focus:bg-default focus:p-2">Skip to content</a>
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
    <ComicDeleteDialog />
    <LibraryRemoveDialog />
  </UApp>
</template>
