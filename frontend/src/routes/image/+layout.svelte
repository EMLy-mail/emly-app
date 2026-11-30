<script lang="ts">
  import type { LayoutProps } from "./$types";
  import TitleBar from "#lib/components/TitleBar.svelte";
  import { Toaster } from "#lib/components/ui/sonner/index.js";

  let { data, children }: LayoutProps = $props();
</script>

<div class="app-layout">
  <TitleBar title="EMLy Viewer" />

  <!-- Content -->
  <main class="content">
    <Toaster />
    {@render children()}
  </main>
</div>

<style>
  :global(body) {
    margin: 0;
    background: var(--background);
    color: var(--foreground);
    overflow: hidden;
  }

  .app-layout {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
    background: var(--background);
    color: var(--foreground);
  }

  .content {
    flex: 1;
    overflow: hidden;
    position: relative;
    background: var(--background);
  }
</style>
