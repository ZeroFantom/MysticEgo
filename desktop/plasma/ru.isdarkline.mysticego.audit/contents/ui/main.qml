import QtQuick
import QtQuick.Layouts
import org.kde.plasma.plasmoid
import org.kde.plasma.components as PC3

PlasmoidItem {
    id: root
    preferredRepresentation: compactRepresentation
    compactRepresentation: PC3.ToolButton {
        icon.name: "applications-games"
        text: "MysticEgo Audit"
        onClicked: root.expanded = !root.expanded
        Accessible.name: text
    }
    fullRepresentation: ColumnLayout {
        Layout.minimumWidth: 230
        Layout.minimumHeight: implicitHeight
        PC3.Label {
            text: "MysticEgo Audit"
            font.bold: true
            Layout.fillWidth: true
        }
        PC3.Label {
            text: "Вход и права проверяются на сервере"
            wrapMode: Text.WordWrap
            Layout.fillWidth: true
        }
        Repeater {
            model: [{"label":"Безопасность аккаунта","url":"https://orchestra.isdarkline.ru/audit-portal/account-security"},{"label":"Профиль","url":"https://orchestra.isdarkline.ru/audit-portal/profile"},{"label":"Коллектив","url":"https://orchestra.isdarkline.ru/audit-portal/collective"},{"label":"Ассистент","url":"https://orchestra.isdarkline.ru/audit-portal/assistant"},{"label":"Creator Hub","url":"https://orchestra.isdarkline.ru/audit-portal/creator-hub"},{"label":"Главная Audit","url":"https://orchestra.isdarkline.ru/audit-portal/"}]
            delegate: PC3.Button {
                required property var modelData
                text: modelData.label
                Layout.fillWidth: true
                onClicked: Qt.openUrlExternally(modelData.url)
            }
        }
    }
}
