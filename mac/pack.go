package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/draw"
	_ "image/jpeg"
	"image/png"
	"os"
	"regexp"
	"strings"
	"time"
)

type packSettings struct {
	App     string `json:"app"`     // the folder with the app: wails.json, build/appicon.png
	Name    string `json:"name"`    // for an app that does not say its name
	Program string `json:"program"` // the linked program
	Time    int64  `json:"time"`    // seconds since 1970, for the files in the zip
	Zip     string `json:"zip"`
}

type packAnswer struct {
	Name       string `json:"name"` // of the app, without .app
	Identifier string `json:"identifier"`
	Version    string `json:"version"`
	Icon       bool   `json:"icon"`
	Bytes      int    `json:"bytes"`
}

const oldestMac = "12.0" // of Go 1.26 and Wails 3

func pack(s packSettings) (*packAnswer, error) {
	var settings struct {
		Name           string
		OutputFilename string
		Info           struct{ ProductName, ProductVersion, Copyright string }
	}
	if data, err := os.ReadFile(s.App + "/wails.json"); err == nil {
		if err := json.Unmarshal(data, &settings); err != nil {
			return nil, fmt.Errorf("wails.json: %w", err)
		}
	}
	title := first(settings.Info.ProductName, settings.Name, s.Name, "App")
	version := settings.Info.ProductVersion
	if !regexp.MustCompile(`^\d+(\.\d+){0,2}$`).MatchString(version) {
		version = "1.0.0"
	}
	program := strings.Trim(regexp.MustCompile(`[^A-Za-z0-9._-]+`).ReplaceAllString(first(settings.OutputFilename, settings.Name, title), "-"), "-.")
	if program == "" {
		program = "app"
	}
	answer := &packAnswer{Name: fileName(title), Version: version, Identifier: identifier(s.App, program)}

	icon, err := makeIcon(s.App + "/build/appicon.png")
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("build/appicon.png: %w", err)
	}
	answer.Icon = icon != nil
	info := infoPlist(title, program, answer.Identifier, version, settings.Info.Copyright, icon != nil)
	resources := resourceList(icon)
	linked, err := os.ReadFile(s.Program)
	if err != nil {
		return nil, err
	}
	signed, err := signProgram(linked, answer.Identifier, info, resources)
	if err != nil {
		return nil, err
	}

	var packed bytes.Buffer
	w := zip.NewWriter(&packed)
	at := answer.Name + ".app/Contents/"
	for _, file := range []struct {
		name string
		data []byte
		mode os.FileMode
	}{{"Info.plist", info, 0o644}, {"MacOS/" + program, signed, 0o755}, {"Resources/iconfile.icns", icon, 0o644}, {"_CodeSignature/CodeResources", resources, 0o644}} {
		if file.data == nil {
			continue
		}
		h := &zip.FileHeader{Name: at + file.name, Method: zip.Deflate, Modified: time.Unix(s.Time, 0).UTC()}
		h.SetMode(file.mode)
		f, err := w.CreateHeader(h)
		if err != nil {
			return nil, err
		}
		if _, err := f.Write(file.data); err != nil {
			return nil, err
		}
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	answer.Bytes = packed.Len()
	return answer, os.WriteFile(s.Zip, packed.Bytes(), 0o644)
}

func first(texts ...string) string {
	for _, text := range texts {
		if text = strings.TrimSpace(text); text != "" {
			return text
		}
	}
	return ""
}

// fileName is the title without what a file name on a Mac, or a download, cannot have.
func fileName(title string) string {
	name := regexp.MustCompile(`[/\\:*?"<>|\x00-\x1f]+`).ReplaceAllString(strings.NewReplacer("'", "", "’", "").Replace(title), " ")
	return first(strings.Trim(strings.Join(strings.Fields(name), " "), "."), "App")
}

// identifier is that of the app's own Info.plist, or com.wails and its name as Wails has it, with .gocoder at the
// end: this app is another one to the Mac than the one that its maker signs, and never takes its place.
func identifier(app, program string) string {
	id := "com.wails." + program
	if data, err := os.ReadFile(app + "/build/darwin/Info.plist"); err == nil {
		m := regexp.MustCompile(`<key>CFBundleIdentifier</key>\s*<string>([A-Za-z0-9.-]+)</string>`).FindSubmatch(data)
		if m != nil {
			id = string(m[1])
		}
	}
	return regexp.MustCompile(`[^A-Za-z0-9.-]+`).ReplaceAllString(id, "-") + ".gocoder"
}

const plistHead = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
`

func infoPlist(title, program, id, version, copyright string, icon bool) []byte {
	var b strings.Builder
	b.WriteString(plistHead + "<dict>\n")
	escape := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
	add := func(key, value string) {
		if value != "" {
			fmt.Fprintf(&b, "\t<key>%s</key>\n\t<string>%s</string>\n", key, escape.Replace(value))
		}
	}
	add("CFBundlePackageType", "APPL")
	add("CFBundleInfoDictionaryVersion", "6.0")
	add("CFBundleName", title)
	add("CFBundleDisplayName", title)
	add("CFBundleExecutable", program)
	add("CFBundleIdentifier", id)
	add("CFBundleVersion", version)
	add("CFBundleShortVersionString", version)
	if icon {
		add("CFBundleIconFile", "iconfile")
	}
	add("LSMinimumSystemVersion", oldestMac)
	add("NSHumanReadableCopyright", copyright)
	b.WriteString("\t<key>NSHighResolutionCapable</key>\n\t<true/>\n</dict>\n</plist>\n")
	return []byte(b.String())
}

// makeIcon makes an .icns file of a picture, with the sizes that a Mac shows.
func makeIcon(name string) ([]byte, error) {
	data, err := os.ReadFile(name)
	if err != nil {
		return nil, err
	}
	picture, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	b := picture.Bounds()
	if b.Dx() == 0 || b.Dy() == 0 || b.Dx() > 4096 || b.Dy() > 4096 {
		return nil, errors.New("the picture has no size that can be an icon")
	}
	from := image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(from, from.Bounds(), picture, b.Min, draw.Src)
	var body []byte
	for _, size := range []struct {
		kind  string
		width int
	}{{"ic07", 128}, {"ic08", 256}, {"ic09", 512}, {"ic10", 1024}} {
		var made bytes.Buffer
		if err := png.Encode(&made, scaled(from, size.width)); err != nil {
			return nil, err
		}
		body = append(body, size.kind...)
		body = binary.BigEndian.AppendUint32(body, uint32(made.Len()+8))
		body = append(body, made.Bytes()...)
	}
	return append(binary.BigEndian.AppendUint32([]byte("icns"), uint32(len(body)+8)), body...), nil
}

// scaled makes the picture width by width points: each is the mean of the part of the picture under it.
func scaled(from *image.RGBA, width int) *image.RGBA {
	to := image.NewRGBA(image.Rect(0, 0, width, width))
	w, h := from.Rect.Dx(), from.Rect.Dy()
	for y := range width {
		y0 := y * h / width
		y1 := max(y0+1, (y+1)*h/width)
		for x := range width {
			x0 := x * w / width
			x1 := max(x0+1, (x+1)*w/width)
			var sum [4]int
			for v := y0; v < y1; v++ {
				row := from.Pix[v*from.Stride+x0*4 : v*from.Stride+x1*4]
				for i, n := range row {
					sum[i&3] += int(n)
				}
			}
			n := (y1 - y0) * (x1 - x0)
			for i := range sum {
				to.Pix[y*to.Stride+x*4+i] = uint8((sum[i] + n/2) / n)
			}
		}
	}
	return to
}

// resourceList is _CodeSignature/CodeResources: the hashes of the app's files, and the rules of codesign for which
// files count.
func resourceList(icon []byte) []byte {
	var files, files2 string
	if icon != nil {
		one, two := sha1.Sum(icon), sha256.Sum256(icon)
		files = "\t\t<key>Resources/iconfile.icns</key>\n\t\t<data>" + base64.StdEncoding.EncodeToString(one[:]) + "</data>\n"
		files2 = "\t\t<key>Resources/iconfile.icns</key>\n\t\t<dict>\n\t\t\t<key>hash2</key>\n\t\t\t<data>" + base64.StdEncoding.EncodeToString(two[:]) + "</data>\n\t\t</dict>\n"
	}
	rule := func(pattern, is string, weight int) string {
		text := "\t\t<key>" + pattern + "</key>\n"
		if weight == 0 {
			return text + "\t\t<true/>\n"
		}
		text += "\t\t<dict>\n"
		if is != "" {
			text += "\t\t\t<key>" + is + "</key>\n\t\t\t<true/>\n"
		}
		return text + fmt.Sprintf("\t\t\t<key>weight</key>\n\t\t\t<real>%d</real>\n\t\t</dict>\n", weight)
	}
	shared := rule(`^Resources/.*\.lproj/`, "optional", 1000) + rule(`^Resources/.*\.lproj/locversion.plist$`, "omit", 1100) + rule(`^Resources/Base\.lproj/`, "", 1010)
	return []byte(plistHead + "<dict>\n\t<key>files</key>\n\t<dict>\n" + files + "\t</dict>\n\t<key>files2</key>\n\t<dict>\n" + files2 + "\t</dict>\n" +
		"\t<key>rules</key>\n\t<dict>\n" + rule("^Resources/", "", 0) + shared + rule("^version.plist$", "", 0) + "\t</dict>\n" +
		"\t<key>rules2</key>\n\t<dict>\n" + rule(`.*\.dSYM($|/)`, "", 11) + rule(`^(.*/)?\.DS_Store$`, "omit", 2000) +
		rule(`^(Frameworks|SharedFrameworks|PlugIns|Plug-ins|XPCServices|Helpers|MacOS|Library/(Automator|Spotlight|LoginItems))/`, "nested", 10) +
		rule("^.*", "", 0) + rule(`^Info\.plist$`, "omit", 20) + rule("^PkgInfo$", "omit", 20) + rule("^Resources/", "", 20) + shared +
		rule("^[^/]+$", "nested", 10) + rule(`^embedded\.provisionprofile$`, "", 20) + rule(`^version\.plist$`, "", 20) + "\t</dict>\n</dict>\n</plist>\n")
}
