//go:build dev

package main

import (
	"os"
	"strings"
)

// Wails v2.17 added a DNS-rebinding guard to the dev server that only accepts
// localhost / IP-literal Host headers. On Windows, though, Wails' own WebView2
// loads the app from http://wails.localhost:<port>, so `wails dev` rejects its
// own window ("Host "wails.localhost:34115" is not an allowed host").
//
// The guard reads WAILS_DEV_ALLOWED_HOSTS when the dev server starts (inside
// wails.Run), so trusting wails.localhost here - only in dev builds - is
// enough. Any hosts the developer already set are kept. "*.localhost" always
// resolves to loopback in Chromium, so this doesn't reopen the rebinding hole.
func init() {
	const envVar = "WAILS_DEV_ALLOWED_HOSTS"
	const host = "wails.localhost"

	current := os.Getenv(envVar)
	for _, h := range strings.Split(current, ",") {
		if strings.EqualFold(strings.TrimSpace(h), host) {
			return
		}
	}
	if current == "" {
		os.Setenv(envVar, host)
	} else {
		os.Setenv(envVar, current+","+host)
	}
}
