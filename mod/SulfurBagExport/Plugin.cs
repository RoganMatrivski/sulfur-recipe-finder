using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using BepInEx;
using BepInEx.Configuration;
using UnityEngine;
using Object = UnityEngine.Object;

namespace SulfurBagExport;

// Press F8 with your inventory open: every item shown (bag, stash, trader...) is copied to the clipboard
// as JSON for the cookbook page, and also saved to BepInEx/bag.json.
[BepInPlugin("sulfur.bagexport", "SULFUR Bag Export", "0.1.0")]
public class Plugin : BaseUnityPlugin
{
    // Member names that might hold a stack count; the first one found on the item wins.
    static readonly string[] QtyNames =
        { "quantity", "amount", "stackSize", "currentStack", "stackCount", "stack", "count", "currentAmount" };
    const BindingFlags All = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly;

    ConfigEntry<KeyboardShortcut> _key;
    Type _itemType;

    void Awake()
    {
        _key = Config.Bind("General", "ExportKey", new KeyboardShortcut(KeyCode.F8), "Copies the open inventory as JSON.");
        Logger.LogInfo("Loaded. Open your inventory and press " + _key.Value);
    }

    void Update()
    {
        if (!_key.Value.IsDown()) return;
        try { Export(); }
        catch (Exception e) { Logger.LogError(e); }
    }

    void Export()
    {
        _itemType ??= FindType("InventoryItem");
        if (_itemType == null) { Logger.LogError("Game type InventoryItem not found."); return; }
        var objs = Object.FindObjectsOfType(_itemType);
        if (objs.Length == 0) { Logger.LogWarning("No items visible. Open your inventory first."); return; }

        string qtyMember = null;
        var sb = new StringBuilder("{\"source\":\"SulfurBagExport 0.1.0\",\"items\":[");
        for (var i = 0; i < objs.Length; i++)
        {
            var it = objs[i];
            var def = Get(it, "itemDefinition");
            var name = Get(def, "LocalizedDisplayName") as string;
            var asset = (def as Object)?.name;
            int? qty = null;
            foreach (var q in QtyNames)
            {
                var v = Get(it, q, ignoreCase: true);
                if (v is int or short or ushort or byte or long) { qty = Convert.ToInt32(v); qtyMember = q; break; }
            }
            var size = Get(def, "inventorySize") is Vector2Int s ? $"[{s.x},{s.y}]" : "null";
            var parent = (it as Component)?.transform.parent?.name;
            if (i > 0) sb.Append(',');
            sb.Append($"{{\"name\":{Js(name ?? asset)},\"asset\":{Js(asset)},\"qty\":{qty?.ToString() ?? "null"},\"size\":{size},\"parent\":{Js(parent)}}}");
        }
        var json = sb.Append("]}").ToString();

        GUIUtility.systemCopyBuffer = json;
        var file = Path.Combine(Paths.BepInExRootPath, "bag.json");
        File.WriteAllText(file, json);
        Logger.LogInfo($"Copied {objs.Length} items to the clipboard and {file}.");
        // Stack counts are a guess at a member name; if none matched, list the members so the name can be fixed.
        if (qtyMember == null)
        {
            Logger.LogWarning("Stack count not found (every item counts as 1). Members of " + _itemType.FullName + ":");
            foreach (var m in Members(_itemType)) Logger.LogWarning("  " + m);
        }
        else Logger.LogInfo("Stack count read from member '" + qtyMember + "'.");
    }

    static Type FindType(string name) =>
        AppDomain.CurrentDomain.GetAssemblies()
            .OrderByDescending(a => a.GetName().Name.StartsWith("PerfectRandom"))
            .SelectMany(a => { try { return a.GetTypes(); } catch (ReflectionTypeLoadException e) { return e.Types.Where(t => t != null); } })
            .FirstOrDefault(t => t.Name == name && typeof(Component).IsAssignableFrom(t));

    // Field or property by name, private ones and base classes included.
    static object Get(object o, string name, bool ignoreCase = false)
    {
        if (o == null) return null;
        var flags = All | (ignoreCase ? BindingFlags.IgnoreCase : 0);
        for (var t = o.GetType(); t != null && t != typeof(object); t = t.BaseType)
        {
            var f = t.GetField(name, flags);
            if (f != null) return f.GetValue(o);
            var p = t.GetProperty(name, flags);
            if (p != null && p.GetIndexParameters().Length == 0) { try { return p.GetValue(o); } catch { return null; } }
        }
        return null;
    }

    static IEnumerable<string> Members(Type type)
    {
        for (var t = type; t != null && t != typeof(MonoBehaviour); t = t.BaseType)
        {
            foreach (var f in t.GetFields(All)) yield return $"{t.Name}.{f.Name} : {f.FieldType.Name} (field)";
            foreach (var p in t.GetProperties(All)) yield return $"{t.Name}.{p.Name} : {p.PropertyType.Name} (property)";
        }
    }

    static string Js(string s)
    {
        if (s == null) return "null";
        var sb = new StringBuilder("\"");
        foreach (var c in s)
            sb.Append(c switch { '"' => "\\\"", '\\' => "\\\\", '\n' => "\\n", '\r' => "\\r", '\t' => "\\t", < ' ' => $"\\u{(int)c:x4}", _ => c.ToString() });
        return sb.Append('"').ToString();
    }
}
