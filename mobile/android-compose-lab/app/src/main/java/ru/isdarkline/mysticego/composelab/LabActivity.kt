package ru.isdarkline.mysticego.composelab

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlin.math.cos
import kotlin.math.sin

private val Night = Color(0xFF090B14)
private val Panel = Color(0xFF1B1A2B)
private val Violet = Color(0xFFD4B9FF)
private val Cyan = Color(0xFF6DE4DB)
private val Ink = Color(0xFFF0EAFB)
private val Muted = Color(0xFFC2B9D2)
private val Palette = darkColorScheme(primary = Violet, onPrimary = Color(0xFF281642),
    secondary = Cyan, background = Night, onBackground = Ink, surface = Panel, onSurface = Ink)

class LabActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        enableEdgeToEdge()
        setContent { MaterialTheme(colorScheme = Palette) { MysticLab() } }
    }
}

internal enum class LabPage(val title: String, val glyph: String) {
    Home("Главная", "◈"), Assistant("ИИ", "✧"), Profile("Профиль", "◎")
}

internal fun profileAxes() = listOf(0.8f, 0.65f, 0.95f, 0.54f, 0.72f, 0.85f, 0.6f, 0.9f)
internal fun transitionMillis(reduced: Boolean) = if (reduced) 0 else 180

@Composable
internal fun MysticLab() {
    var pageName by rememberSaveable { mutableStateOf(LabPage.Home.name) }
    var reduced by rememberSaveable { mutableStateOf(false) }
    val page = LabPage.valueOf(pageName)
    Scaffold(
        containerColor = Night,
        bottomBar = {
            NavigationBar(containerColor = Panel) {
                LabPage.entries.forEach { destination ->
                    NavigationBarItem(selected = page == destination,
                        onClick = { pageName = destination.name },
                        icon = { Text(destination.glyph) },
                        label = { Text(destination.title) })
                }
            }
        }
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)
            .background(Brush.verticalGradient(listOf(Night, Color(0xFF17132A), Night)))) {
            Column(Modifier.padding(horizontal = 24.dp, vertical = 16.dp)) {
                Text("MYSTICEGO", style = MaterialTheme.typography.headlineSmall, color = Violet)
                Text("Лаборатория интерфейса · без подключения к аккаунту", color = Muted)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Уменьшить движение", Modifier.weight(1f), color = Ink)
                    Switch(checked = reduced, onCheckedChange = { reduced = it })
                }
            }
            AnimatedContent(targetState = page, transitionSpec = {
                fadeIn(tween(transitionMillis(reduced))) togetherWith
                    fadeOut(tween(transitionMillis(reduced)))
            }, modifier = Modifier.weight(1f), label = "lab-page") { screen ->
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    when (screen) {
                        LabPage.Home -> {
                            LabCard("Цифровая идентичность", "Демонстрационный профиль. Реальные данные не загружаются.")
                            Button(onClick = { pageName = LabPage.Profile.name },
                                modifier = Modifier.fillMaxWidth()) { Text("Открыть профиль") }
                            LabCard("Локальный интеллект", "Нативная интеграция LiteRT-LM остаётся в действующем клиенте.")
                            OutlinedButton(onClick = { pageName = LabPage.Assistant.name },
                                modifier = Modifier.fillMaxWidth()) { Text("Интерфейс ассистента") }
                        }
                        LabPage.Assistant -> {
                            LabCard("Ассистент · макет", "Сеть и модель отключены. Запросы не отправляются.")
                            LabCard("Пример ответа", "Здесь будет отображаться состояние локальной генерации.")
                        }
                        LabPage.Profile -> {
                            LabCard("Ego Profile", "Пример атрибутики · синтетические данные")
                            Radar(profileAxes())
                            Text("Логика · Воля · Эмпатия · Интуиция · Адаптация · Творчество · Память · Контроль", color = Muted)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LabCard(title: String, body: String) {
    Card(colors = CardDefaults.cardColors(containerColor = Panel), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge, color = Violet)
            Text(body, color = Ink)
        }
    }
}

@Composable
private fun Radar(values: List<Float>) {
    Canvas(Modifier.fillMaxWidth().height(220.dp).semantics {
        contentDescription = "Демонстрационный радар восьми атрибутов"
    }) {
        val center = Offset(size.width / 2, size.height / 2)
        val radius = size.minDimension * 0.44f
        fun point(i: Int, r: Float): Offset {
            val a = i * Math.PI / 4 - Math.PI / 2
            return center + Offset((cos(a) * radius * r).toFloat(), (sin(a) * radius * r).toFloat())
        }
        fun polygon(r: (Int) -> Float) = Path().apply {
            for (i in 0..7) {
                val p = point(i, r(i))
                if (i == 0) moveTo(p.x, p.y) else lineTo(p.x, p.y)
            }
            close()
        }
        for (r in listOf(.25f, .5f, .75f, 1f)) drawPath(polygon { r }, Muted.copy(alpha = .3f), style = Stroke(1.dp.toPx()))
        for (i in 0..7) drawLine(Muted.copy(alpha = .3f), center, point(i, 1f))
        val data = polygon { values[it].coerceIn(0f, 1f) }
        drawPath(data, Violet.copy(alpha = .22f))
        drawPath(data, Cyan, style = Stroke(2.dp.toPx()))
    }
}
