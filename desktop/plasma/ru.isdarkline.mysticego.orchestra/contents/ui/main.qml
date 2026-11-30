import QtQuick
import QtQuick.Layouts
import org.kde.plasma.plasmoid
import org.kde.plasma.components as PC3

PlasmoidItem {
    id: root
    preferredRepresentation: compactRepresentation
    compactRepresentation: PC3.ToolButton {
        icon.name: "network-server"
        text: "MysticEgo Orchestra"
        onClicked: root.expanded = !root.expanded
        Accessible.name: text
    }
    fullRepresentation: ColumnLayout {
        Layout.minimumWidth: 230
        Layout.minimumHeight: implicitHeight
        PC3.Label {
            text: "MysticEgo Orchestra"
            font.bold: true
            Layout.fillWidth: true
        }
        PC3.Label {
            text: "Вход и права проверяются на сервере"
            wrapMode: Text.WordWrap
            Layout.fillWidth: true
        }
        Repeater {
            model: [{"label":"Безопасность аккаунта","url":"https://orchestra.isdarkline.ru/account-security"},{"label":"Orchestra","url":"https://orchestra.isdarkline.ru/"},{"label":"Инфраструктура","url":"https://orchestra.isdarkline.ru/infrastructure/capacity"},{"label":"Timeweb","url":"https://orchestra.isdarkline.ru/infrastructure/billing"},{"label":"Финансы проекта (владелец)","url":"https://orchestra.isdarkline.ru/infrastructure/funding"},{"label":"Студии и клоны","url":"https://orchestra.isdarkline.ru/infrastructure/studios"}]
            delegate: PC3.Button {
                required property var modelData
                text: modelData.label
                Layout.fillWidth: true
                onClicked: Qt.openUrlExternally(modelData.url)
            }
        }
    }
}
