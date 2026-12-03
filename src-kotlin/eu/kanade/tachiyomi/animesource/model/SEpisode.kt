package eu.kanade.tachiyomi.animesource.model

interface SEpisode {
    var url: String
    var name: String
    var date_upload: Long
    var episode_number: Float
    var scanlator: String?

    fun copy() = create().also {
        it.url = url
        it.name = name
        it.date_upload = date_upload
        it.episode_number = episode_number
        it.scanlator = scanlator
    }

    companion object {
        fun create(): SEpisode = SEpisodeImpl()
    }
}

class SEpisodeImpl : SEpisode {
    override lateinit var url: String
    override lateinit var name: String
    override var date_upload: Long = 0
    override var episode_number: Float = -1f
    override var scanlator: String? = null
}
