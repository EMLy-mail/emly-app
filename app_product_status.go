// Package main provides the product status check (service availability and
// end-of-life notices) exposed to the frontend.
package main

// ProductStatusModeNormal is the regular operating mode.
const ProductStatusModeNormal = "normal"

// ProductStatusModeEOL signals that EMLy has been discontinued: no further
// feature, bug fix or security updates will be released.
const ProductStatusModeEOL = "eol"

// ProductStatus mirrors the payload returned by the product status API:
//
//	{
//	  "enabled": true,
//	  "mode": "normal",
//	  "reason": null,
//	  "until": null
//	}
//
// Reason and Until are pointers so a JSON null stays distinguishable from an
// empty string.
type ProductStatus struct {
	Enabled bool    `json:"enabled"`
	Mode    string  `json:"mode"`
	Reason  *string `json:"reason"`
	Until   *string `json:"until"`
}

// GetProductStatus returns the current product status. This is exposed to
// the frontend, which shows the end-of-life dialog at startup when Enabled
// is false and Mode is "eol".
//
// TODO: fetch from the real product status API once it exists (reuse
// a.httpClient with a short timeout, like CheckBugReportAPI, and fall back
// to the normal status on any error so an unreachable API never shows the
// EOL notice). For now it returns a hard-coded EOL value.
func (a *App) GetProductStatus() ProductStatus {
	return ProductStatus{
		Enabled: false,
		Mode:    ProductStatusModeEOL,
		Reason:  nil,
		Until:   nil,
	}
}
