// Package menu has the parts of the menus of Wails 2 that this bridge carries over to Wails 3.
package menu

type Role int

const (
	NoRole Role = iota
	AppMenuRole
	EditMenuRole
	WindowMenuRole
)

type CallbackData struct{ MenuItem *MenuItem }
type Callback func(*CallbackData)

type MenuItem struct {
	Label     string
	Role      Role
	Separator bool
	Disabled  bool
	SubMenu   *Menu
	Click     Callback
}

type Menu struct{ Items []*MenuItem }

func NewMenu() *Menu { return &Menu{} }

func (m *Menu) Append(item *MenuItem) { m.Items = append(m.Items, item) }

func (m *Menu) AddSeparator() { m.Append(&MenuItem{Separator: true}) }

func (m *Menu) AddSubmenu(label string) *Menu {
	sub := NewMenu()
	m.Append(&MenuItem{Label: label, SubMenu: sub})
	return sub
}

func AppMenu() *MenuItem    { return &MenuItem{Role: AppMenuRole} }
func EditMenu() *MenuItem   { return &MenuItem{Role: EditMenuRole} }
func WindowMenu() *MenuItem { return &MenuItem{Role: WindowMenuRole} }
