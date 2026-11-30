using Models.Commands;
using Models.Commands.Scanner;
using System.Reflection;
using Xunit;

namespace TestMagicCommands;

public sealed class XmlDocSummaryReaderTests
{
    [Fact]
    public void ReadsSummaryAndParameterForExactMethodOverload()
    {
        var type = typeof(DocumentedMethods);
        var reader = XmlDocSummaryReader.ForAssembly(type.Assembly);
        var integer = type.GetMethod(nameof(DocumentedMethods.Load), [typeof(int)])!;
        var text = type.GetMethod(nameof(DocumentedMethods.Load), [typeof(string)])!;

        Assert.Equal("Документированные методы.", reader.GetTypeSummary(type));
        Assert.Equal("Загрузка по номеру.", reader.GetMethodSummary(integer));
        Assert.Equal("Номер записи.", reader.GetParameterDescription(integer, "id"));
        Assert.Equal("Загрузка по имени.", reader.GetMethodSummary(text));
        Assert.Equal("Имя записи.", reader.GetParameterDescription(text, "id"));
        Assert.Null(reader.GetMethodSummary(type.GetMethod(nameof(DocumentedMethods.Loa))!));
    }

    [Fact]
    public void ReadsGenericSignatureOnAConstructedNestedType()
    {
        var type = typeof(Container<int>.Nested<string>);
        var reader = XmlDocSummaryReader.ForAssembly(type.Assembly);
        var method = type.GetMethod("Apply")!.MakeGenericMethod(typeof(double));

        Assert.Equal("Вложенный тип.", reader.GetTypeSummary(type));
        Assert.Equal("Обрабатывает коллекцию.", reader.GetMethodSummary(method));
        Assert.Equal("Коллекция для обработки.", reader.GetParameterDescription(method, "items"));
    }

    [Fact]
    public void ScanEnumeratesAssembliesOnce()
    {
        var reads = 0;
        IEnumerable<Assembly> Assemblies()
        {
            reads++;
            yield return typeof(DocumentedMethods).Assembly;
        }

        var result = new CapabilityScanner().Scan(Assemblies());

        Assert.NotEmpty(result);
        Assert.Equal(1, reads);
    }

    /// <summary>Документированные методы.</summary>
    private sealed class DocumentedMethods
    {
        /// <summary>Загрузка по номеру.</summary>
        /// <param name="id">Номер записи.</param>
        public void Load(int id) { }

        /// <summary>Загрузка по имени.</summary>
        /// <param name="id">Имя записи.</param>
        public void Load(string id) { }

        public void Loa() { }
    }

    private sealed class Container<T> where T : notnull
    {
        /// <summary>Вложенный тип.</summary>
        public sealed class Nested<TValue>
        {
            /// <summary>Обрабатывает коллекцию.</summary>
            /// <param name="items">Коллекция для обработки.</param>
            public void Apply<TItem>(ref Dictionary<T, List<TItem[,]>> items) { }
        }
    }
}
