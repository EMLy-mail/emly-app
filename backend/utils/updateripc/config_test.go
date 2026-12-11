package updateripc

import (
	"testing"

	"emly/backend/utils/updateripc/ipcpb"
)

func TestConfigFromResponse(t *testing.T) {
	meta := IPCMeta{ResponseSenderVersion: "1.8.3"}
	resp := &ipcpb.Envelope{Body: &ipcpb.Envelope_ConfigResponse{ConfigResponse: &ipcpb.ConfigResponse{
		DocumentJson:    []byte(`{"schemaVersion":1,"revision":42}`),
		Revision:        42,
		GeneratedAt:     "2026-12-01T00:00:00Z",
		FetchedAt:       "2026-12-11T08:00:00Z",
		Source:          ipcpb.ConfigResponse_CACHE,
		Stale:           true,
		HostWhitelisted: true,
	}}}
	got, err := configFromResponse(resp, meta)
	if err != nil {
		t.Fatal(err)
	}
	want := Config{
		DocumentJSON:    `{"schemaVersion":1,"revision":42}`,
		Revision:        42,
		GeneratedAt:     "2026-12-01T00:00:00Z",
		FetchedAt:       "2026-12-11T08:00:00Z",
		Source:          "cache",
		Stale:           true,
		HostWhitelisted: true,
		Meta:            meta,
	}
	if got != want {
		t.Fatalf("configFromResponse = %+v, want %+v", got, want)
	}
}

func TestConfigSource(t *testing.T) {
	for src, want := range map[ipcpb.ConfigResponse_Source]string{
		ipcpb.ConfigResponse_REMOTE:             "remote",
		ipcpb.ConfigResponse_CACHE:              "cache",
		ipcpb.ConfigResponse_DEFAULT:            "default",
		ipcpb.ConfigResponse_SOURCE_UNSPECIFIED: "unspecified",
		ipcpb.ConfigResponse_Source(99):         "unspecified",
	} {
		if got := configSource(src); got != want {
			t.Errorf("configSource(%v) = %q, want %q", src, got, want)
		}
	}
}

func TestConfigFromResponseWrongBody(t *testing.T) {
	meta := IPCMeta{ResponseSenderVersion: "1.8.3"}
	resp := &ipcpb.Envelope{Body: &ipcpb.Envelope_SystemInfoResponse{SystemInfoResponse: &ipcpb.SystemInfoResponse{}}}
	got, err := configFromResponse(resp, meta)
	if err == nil {
		t.Fatal("expected an error for a non-ConfigResponse body")
	}
	if got != (Config{Meta: meta}) {
		t.Fatalf("got %+v, want only Meta set", got)
	}
}
