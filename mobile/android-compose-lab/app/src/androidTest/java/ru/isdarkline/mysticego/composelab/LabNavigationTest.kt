package ru.isdarkline.mysticego.composelab
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Rule
import org.junit.Test
class LabNavigationTest {
    @get:Rule val rule = createAndroidComposeRule<LabActivity>()
    @Test fun demoNavigationAndDisclosure() {
        rule.onNodeWithText("Открыть профиль").performClick()
        rule.onNodeWithText("Ego Profile").assertIsDisplayed()
        rule.onNodeWithContentDescription("Демонстрационный радар восьми атрибутов").assertExists()
        rule.onNodeWithText("ИИ").performClick()
        rule.onNodeWithText("Сеть и модель отключены. Запросы не отправляются.").assertIsDisplayed()
    }
}
